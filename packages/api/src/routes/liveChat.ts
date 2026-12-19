import { Router, type Router as ExpressRouter } from "express";
import { query } from "../config/database";
import { redisClient } from "../config/redis";
import { authenticate, optionalAuth } from "../middleware/auth";
import { asyncHandler } from "../utils/asyncHandler";
import { ok } from "../utils/response";
import { badRequest, forbidden, notFound } from "../middleware/errorHandler";
import { getChannelAccess, isUuid } from "../middleware/channelAccess";
import { moderateText } from "../services/textModeration";
import { haggleSettlementQueue } from "../config/queue";
import type { AuthedRequest, AuthUser } from "../types";

/**
 * Live chat on a channel (with remove / mute / block), and giveaways during a
 * live show. Moderators: the channel's team, network staff, and the seller
 * hosting a live shop on the channel right now.
 */
const router: ExpressRouter = Router();

/** Broadcast to a socket room from any process. */
export async function broadcast(room: string, event: string, payload: unknown): Promise<void> {
  await redisClient.publish("haggle:events", JSON.stringify({ room, event, payload })).catch(() => 0);
}
const channelRoom = (id: string) => `channel:${id}`;

async function canModerate(user: AuthUser | undefined, channelId: string): Promise<boolean> {
  if (!user) return false;
  if (await getChannelAccess(user, channelId)) return true;
  const { rows } = await query(
    "SELECT 1 FROM live_shops WHERE channel_id=$1 AND host_id=$2 AND status='live' LIMIT 1",
    [channelId, user.id]
  );
  return rows.length > 0;
}

async function chatBan(channelId: string, userId: string): Promise<{ until: Date | null } | null> {
  const { rows } = await query<{ until: Date | null }>(
    "SELECT until FROM channel_chat_bans WHERE channel_id=$1 AND user_id=$2 AND (until IS NULL OR until > NOW())",
    [channelId, userId]
  );
  return rows[0] ?? null;
}

function channelParam(id: string): string {
  if (!isUuid(id)) throw notFound("Channel not found");
  return id;
}

// ─────────────────────────────── chat ───────────────────────────────

// GET /api/channels/:channelId/chat — the last 50 messages.
router.get(
  "/channels/:channelId/chat",
  optionalAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const channelId = channelParam(req.params.channelId);
    const { rows } = await query(
      `SELECT m.id, m.body, m.created_at, m.user_id,
              COALESCE(u.display_name, u.username) AS name, u.avatar_url
         FROM live_chat_messages m JOIN users u ON u.id = m.user_id
        WHERE m.channel_id = $1 AND m.removed_at IS NULL
        ORDER BY m.created_at DESC LIMIT 50`,
      [channelId]
    );
    const me = req.user;
    const ban = me ? await chatBan(channelId, me.id) : null;
    ok(res, {
      messages: rows.reverse(),
      canModerate: await canModerate(me, channelId),
      muted: ban ? { until: ban.until } : null,
    });
  })
);

// POST /api/channels/:channelId/chat { body }
router.post(
  "/channels/:channelId/chat",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    const channelId = channelParam(req.params.channelId);
    const body = String(req.body?.body ?? "").replace(/\s+/g, " ").trim();
    if (!body) throw badRequest("Type a message");
    if (body.length > 300) throw badRequest("Keep it under 300 characters");
    const ban = await chatBan(channelId, req.user!.id);
    if (ban) throw forbidden(ban.until ? "You're muted in this chat for now" : "You can't chat on this channel");
    // One message every 2 seconds per person.
    const slow = await redisClient.set(`chat:slow:${channelId}:${req.user!.id}`, "1", "PX", 2000, "NX");
    if (!slow) throw badRequest("Slow down a little");
    const mod = moderateText(body);
    if (!mod.ok) throw badRequest("That message isn't allowed here");

    const { rows } = await query<{ id: string; created_at: Date }>(
      "INSERT INTO live_chat_messages (channel_id, user_id, body) VALUES ($1,$2,$3) RETURNING id, created_at",
      [channelId, req.user!.id, body]
    );
    const u = await query<{ name: string; avatar_url: string | null }>(
      "SELECT COALESCE(display_name, username) AS name, avatar_url FROM users WHERE id=$1",
      [req.user!.id]
    );
    const message = { id: rows[0].id, body, created_at: rows[0].created_at, user_id: req.user!.id, ...u.rows[0] };
    await broadcast(channelRoom(channelId), "chat-message", { channelId, message });
    ok(res, { message }, 201);
  })
);

// POST /api/channels/:channelId/chat/:messageId/remove (moderators)
router.post(
  "/channels/:channelId/chat/:messageId/remove",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    const channelId = channelParam(req.params.channelId);
    if (!(await canModerate(req.user, channelId))) throw forbidden("Only the host and channel team can moderate");
    if (!isUuid(req.params.messageId)) throw notFound("Message not found");
    await query(
      "UPDATE live_chat_messages SET removed_at=NOW(), removed_by=$3 WHERE id=$1 AND channel_id=$2",
      [req.params.messageId, channelId, req.user!.id]
    );
    await broadcast(channelRoom(channelId), "chat-removed", { channelId, messageIds: [req.params.messageId] });
    ok(res, { removed: true });
  })
);

// POST /api/channels/:channelId/chat/ban { userId, minutes } — minutes left out = block.
router.post(
  "/channels/:channelId/chat/ban",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    const channelId = channelParam(req.params.channelId);
    if (!(await canModerate(req.user, channelId))) throw forbidden("Only the host and channel team can moderate");
    const userId = String(req.body?.userId ?? "");
    if (!isUuid(userId)) throw badRequest("Who should be muted?");
    if (userId === req.user!.id) throw badRequest("You can't mute yourself");
    const minutes = req.body?.minutes == null ? null : Math.max(1, Math.min(10080, Math.round(Number(req.body.minutes))));
    await query(
      `INSERT INTO channel_chat_bans (channel_id, user_id, until, banned_by)
       VALUES ($1,$2, CASE WHEN $3::int IS NULL THEN NULL ELSE NOW() + ($3::int || ' minutes')::interval END, $4)
       ON CONFLICT (channel_id, user_id) DO UPDATE SET until=EXCLUDED.until, banned_by=EXCLUDED.banned_by, created_at=NOW()`,
      [channelId, userId, minutes, req.user!.id]
    );
    // A block also clears their messages from the chat.
    let removed: string[] = [];
    if (minutes == null) {
      const r = await query<{ id: string }>(
        `UPDATE live_chat_messages SET removed_at=NOW(), removed_by=$3
          WHERE channel_id=$1 AND user_id=$2 AND removed_at IS NULL AND created_at > NOW() - interval '1 day'
          RETURNING id`,
        [channelId, userId, req.user!.id]
      );
      removed = r.rows.map((x) => x.id);
      if (removed.length) await broadcast(channelRoom(channelId), "chat-removed", { channelId, messageIds: removed });
    }
    await broadcast(`user:${userId}`, "chat-muted", { channelId, minutes });
    ok(res, { muted: true, minutes, removed: removed.length });
  })
);

// DELETE /api/channels/:channelId/chat/ban/:userId — unmute / unblock.
router.delete(
  "/channels/:channelId/chat/ban/:userId",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    const channelId = channelParam(req.params.channelId);
    if (!(await canModerate(req.user, channelId))) throw forbidden("Only the host and channel team can moderate");
    await query("DELETE FROM channel_chat_bans WHERE channel_id=$1 AND user_id=$2", [channelId, req.params.userId]);
    ok(res, { unmuted: true });
  })
);

// ───────────────────────────── giveaways ─────────────────────────────

interface GiveawayRow {
  id: string;
  channel_id: string;
  seller_id: string;
  product_id: string | null;
  title: string;
  status: string;
  ends_at: Date;
  entry_count: number;
}

const kGiveaway = (channelId: string) => `giveaway:active:${channelId}`;
const kEntries = (id: string) => `giveaway:entries:${id}`;

// POST /api/giveaways { channelId, title, productId?, durationSeconds }
router.post(
  "/giveaways",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    const { channelId, title, productId, liveShopId } = req.body as Record<string, string | undefined>;
    if (!channelId || !isUuid(channelId)) throw badRequest("Pick the channel you're live on");
    if (!(await canModerate(req.user, channelId))) throw forbidden("Only the host and channel team can run giveaways");
    const seconds = Math.round(Number(req.body?.durationSeconds ?? 60));
    if (!Number.isFinite(seconds) || seconds < 15 || seconds > 600) throw badRequest("Giveaways run 15 seconds to 10 minutes");
    if (await redisClient.get(kGiveaway(channelId))) throw badRequest("A giveaway is already running on this channel");

    let name = String(title ?? "").trim();
    if (productId) {
      if (!isUuid(productId)) throw notFound("Product not found");
      const p = await query<{ seller_id: string; title: string }>("SELECT seller_id, title FROM products WHERE id=$1", [productId]);
      if (!p.rows[0]) throw notFound("Product not found");
      if (p.rows[0].seller_id !== req.user!.id && req.user!.role !== "super_admin") throw forbidden("Give away your own products");
      name = name || p.rows[0].title;
    }
    if (!name) throw badRequest("What are you giving away?");

    const { rows } = await query<GiveawayRow>(
      `INSERT INTO giveaways (channel_id, seller_id, product_id, live_shop_id, title, ends_at)
       VALUES ($1,$2,$3,$4,$5, NOW() + ($6::int || ' seconds')::interval) RETURNING *`,
      [channelId, req.user!.id, productId ?? null, liveShopId && isUuid(liveShopId) ? liveShopId : null, name.slice(0, 255), seconds]
    );
    const g = rows[0];
    await redisClient.set(kGiveaway(channelId), g.id, "EX", seconds + 600);
    await haggleSettlementQueue.add(
      "giveaway",
      { auctionId: g.id },
      { delay: seconds * 1000, jobId: `giveaway-${g.id}`, removeOnComplete: true }
    );
    await broadcast(channelRoom(channelId), "giveaway-started", {
      giveawayId: g.id,
      title: g.title,
      endsAt: new Date(g.ends_at).getTime(),
      entries: 0,
    });
    ok(res, { giveaway: g }, 201);
  })
);

// POST /api/giveaways/:id/enter
router.post(
  "/giveaways/:id/enter",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!isUuid(req.params.id)) throw notFound("Giveaway not found");
    const { rows } = await query<GiveawayRow & { digital: boolean | null }>(
      `SELECT g.*, p.is_digital AS digital FROM giveaways g LEFT JOIN products p ON p.id = g.product_id WHERE g.id=$1`,
      [req.params.id]
    );
    const g = rows[0];
    if (!g || g.status !== "live" || new Date(g.ends_at).getTime() < Date.now()) throw badRequest("This giveaway has ended");
    if (g.seller_id === req.user!.id) throw badRequest("You're running this giveaway");
    if (g.product_id && !g.digital) {
      const u = await query<{ has: boolean }>("SELECT shipping_address IS NOT NULL AS has FROM users WHERE id=$1", [req.user!.id]);
      if (!u.rows[0]?.has) {
        ok(res, { requiresShippingAddress: true }, 428);
        return;
      }
    }
    const added = await redisClient.sadd(kEntries(g.id), req.user!.id);
    await redisClient.expire(kEntries(g.id), 86400);
    const entries = await redisClient.scard(kEntries(g.id));
    if (added) await broadcast(channelRoom(g.channel_id), "giveaway-entries", { giveawayId: g.id, entries });
    ok(res, { entered: true, entries });
  })
);

// POST /api/giveaways/:id/end — the host ends it now and picks the winner.
router.post(
  "/giveaways/:id/end",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!isUuid(req.params.id)) throw notFound("Giveaway not found");
    const { rows } = await query<GiveawayRow>("SELECT * FROM giveaways WHERE id=$1", [req.params.id]);
    const g = rows[0];
    if (!g) throw notFound("Giveaway not found");
    if (!(await canModerate(req.user, g.channel_id))) throw forbidden("Not your giveaway");
    await haggleSettlementQueue.remove(`giveaway-${g.id}`).catch(() => 0);
    await haggleSettlementQueue.add("giveaway", { auctionId: g.id }, { jobId: `giveaway-now-${g.id}`, removeOnComplete: true });
    ok(res, { ending: true });
  })
);

// GET /api/channels/:channelId/giveaway — the giveaway running now.
router.get(
  "/channels/:channelId/giveaway",
  optionalAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const channelId = channelParam(req.params.channelId);
    const id = await redisClient.get(kGiveaway(channelId));
    if (!id) {
      ok(res, { giveaway: null });
      return;
    }
    const { rows } = await query<GiveawayRow>("SELECT * FROM giveaways WHERE id=$1 AND status='live'", [id]);
    const g = rows[0];
    if (!g) {
      ok(res, { giveaway: null });
      return;
    }
    const [entries, entered] = await Promise.all([
      redisClient.scard(kEntries(g.id)),
      req.user ? redisClient.sismember(kEntries(g.id), req.user.id) : Promise.resolve(0),
    ]);
    ok(res, {
      giveaway: { giveawayId: g.id, title: g.title, endsAt: new Date(g.ends_at).getTime(), entries, entered: Boolean(entered) },
    });
  })
);

export default router;
