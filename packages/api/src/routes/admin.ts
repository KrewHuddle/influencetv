import { Router, type Router as ExpressRouter } from "express";
import { query } from "../config/database";
import { redisClient } from "../config/redis";
import { authenticate, clearUserCache } from "../middleware/auth";
import { requireRole } from "../middleware/requireRole";
import { releaseNow } from "../services/releases";
import { asyncHandler } from "../utils/asyncHandler";
import { ok } from "../utils/response";
import { badRequest, notFound } from "../middleware/errorHandler";
import { parsePagination, paginate } from "../utils/pagination";
import { getIo, rooms } from "../sockets";
import { cancelAuction } from "../services/HaggleEngine";
import { createChannelWithOwner } from "../services/channelOnboarding";
import {
  channelTeamEmails,
  getNonPaymentAction,
  PAYMENT_GRACE_DAYS,
  setPlayout,
  suspendChannel,
  unsuspendChannel,
  type SuspensionReason,
} from "../services/channelStatus";
import { channelApprovedEmail, channelChangesRequestedEmail, sendEmail } from "../config/email";
import { env } from "../config/env";
import type { AuthedRequest } from "../types";
import { enforcePlanLimits, planAllows } from "../services/planLimits";
import { isUuid } from "../middleware/channelAccess";
import type { ChannelPlan } from "../config/pricing";

const router: ExpressRouter = Router();

// Admin console is staff-only (moderator / channel_manager / super_admin —
// all rank >= moderator). Destructive, financial, and user/role operations are
// further restricted to super_admin via `superOnly` on the relevant routes.
router.use(authenticate, requireRole("moderator"));
const superOnly = requireRole("super_admin");

async function logAudit(req: AuthedRequest, action: string, targetType: string, targetId: string, data?: unknown): Promise<void> {
  await query(
    `INSERT INTO audit_log (admin_id, action, target_type, target_id, new_values, ip_address, user_agent)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [req.user!.id, action, targetType, targetId, data ? JSON.stringify(data) : null, req.ip ?? null, req.headers["user-agent"] ?? null]
  ).catch(() => undefined);
}

// ─────────────────────── overview ───────────────────────
router.get(
  "/overview",
  asyncHandler(async (_req, res) => {
    const [live, today, queues, mrr, haggle, recentWon] = await Promise.all([
      query<{ viewers: string; active: string; ingesting: string }>(
        `SELECT COALESCE(SUM(viewer_count),0) AS viewers,
                COUNT(*) FILTER (WHERE status='active') AS active,
                COUNT(*) FILTER (WHERE status='active') AS ingesting
         FROM channels`
      ),
      query<{ signups: string; subs: string; revenue: string; gmv: string }>(
        `SELECT
           (SELECT COUNT(*) FROM users WHERE created_at::date=CURRENT_DATE) AS signups,
           (SELECT COUNT(*) FROM subscriptions WHERE created_at::date=CURRENT_DATE) AS subs,
           (SELECT COALESCE(SUM(amount_paid),0) FROM invoices WHERE paid_at::date=CURRENT_DATE) AS revenue,
           (SELECT COALESCE(SUM(subtotal_cents),0) FROM orders WHERE status<>'pending' AND created_at::date=CURRENT_DATE) AS gmv`
      ),
      query<{ videos: string; products: string; dmca: string }>(
        `SELECT
           (SELECT COUNT(*) FROM videos WHERE status='processing' OR status='uploading') AS videos,
           (SELECT COUNT(*) FROM products WHERE status='pending') AS products,
           (SELECT COUNT(*) FROM dmca_notices WHERE status IN ('received','under_review')) AS dmca`
      ),
      query<{ mrr: string }>(
        `SELECT COALESCE(SUM(CASE WHEN plan='premium' THEN 1499 WHEN plan='ultra' THEN 2499 ELSE 0 END),0) AS mrr
         FROM subscriptions WHERE status='active'`
      ),
      query<{ active: string; bids: string; today_gmv: string }>(
        `SELECT
           (SELECT COUNT(*) FROM haggle_auctions WHERE status IN ('live','ending')) AS active,
           (SELECT COALESCE(SUM(current_bid_cents),0) FROM haggle_auctions WHERE status IN ('live','ending')) AS bids,
           (SELECT COALESCE(SUM(final_price_cents),0) FROM haggle_auctions WHERE status='sold' AND updated_at::date=CURRENT_DATE) AS today_gmv`
      ),
      query(
        `SELECT a.id, a.title, a.final_price_cents, u.username AS winner
         FROM haggle_auctions a LEFT JOIN users u ON u.id=a.current_winner_id
         WHERE a.status='sold' ORDER BY a.updated_at DESC LIMIT 5`
      ),
    ]);

    ok(res, {
      live: {
        totalViewers: Number(live.rows[0].viewers),
        activeChannels: Number(live.rows[0].active),
        streamsIngesting: Number(live.rows[0].ingesting),
      },
      today: {
        newSignups: Number(today.rows[0].signups),
        newSubscriptions: Number(today.rows[0].subs),
        revenueCents: Number(today.rows[0].revenue),
        gmvCents: Number(today.rows[0].gmv),
      },
      mtd: { mrrCents: Number(mrr.rows[0].mrr) },
      queues: {
        pendingVideoReview: Number(queues.rows[0].videos),
        pendingProductReview: Number(queues.rows[0].products),
        openDmcaNotices: Number(queues.rows[0].dmca),
      },
      haggle: {
        activeAuctions: Number(haggle.rows[0].active),
        currentBidsCents: Number(haggle.rows[0].bids),
        todayGmvCents: Number(haggle.rows[0].today_gmv),
        recentWon: recentWon.rows,
      },
    });
  })
);

// ─────────────────────── channels ───────────────────────
router.get(
  "/channels",
  asyncHandler(async (_req, res) => {
    const { rows } = await query(
      `SELECT c.id, c.name, c.slug, c.genre, c.status, c.viewer_count, c.requires_premium, c.is_main, c.mode,
              c.review_status, c.submitted_at, c.suspended_at, c.suspension_reason, c.suspension_note,
              c.plan, c.plan_status, c.payouts_enabled, c.payment_failed_at, c.is_network, c.comp_plan,
              (SELECT string_agg(COALESCE(u.display_name, u.email), ', ' ORDER BY m.created_at)
                 FROM channel_members m JOIN users u ON u.id = m.user_id
                WHERE m.channel_id = c.id AND m.role = 'owner') AS owners,
              (SELECT string_agg(i.email, ', ' ORDER BY i.created_at)
                 FROM channel_invites i
                WHERE i.channel_id = c.id AND i.role = 'owner') AS invited_owners
       FROM channels c
       ORDER BY (c.review_status = 'submitted') DESC, c.is_main DESC, c.name`
    );
    ok(res, { channels: rows });
  })
);

router.post(
  "/channels",
  superOnly,
  asyncHandler(async (req: AuthedRequest, res) => {
    const { name, slug, genre, description, requiresPremium } = req.body as {
      name: string; slug: string; genre?: string; description?: string; requiresPremium?: boolean;
    };
    if (!name || !slug) throw badRequest("name, slug required");
    const { rows } = await query<{ id: string }>(
      `INSERT INTO channels (name, slug, genre, description, requires_premium, created_by, stream_key)
       VALUES ($1,$2,$3,$4,$5,$6, encode(gen_random_bytes(32),'hex')) RETURNING id`,
      [name, slug, genre ?? null, description ?? null, requiresPremium ?? false, req.user!.id]
    );
    await logAudit(req, "channel.create", "channel", rows[0].id);
    ok(res, { id: rows[0].id }, 201);
  })
);

// POST /api/admin/channels/onboard — create a channel and hand it to its owner
// in one step. If the owner has no account yet they are emailed an invite and
// become the owner automatically once they sign up and verify.
router.post(
  "/channels/onboard",
  superOnly,
  asyncHandler(async (req: AuthedRequest, res) => {
    const b = (req.body ?? {}) as {
      name?: string; slug?: string; genre?: string; description?: string;
      requiresPremium?: boolean; ownerEmail?: string;
    };
    const result = await createChannelWithOwner({
      name: b.name ?? "", slug: b.slug, genre: b.genre, description: b.description,
      requiresPremium: b.requiresPremium, ownerEmail: b.ownerEmail ?? "", actorId: req.user!.id,
      reviewStatus: "approved",
    });
    const name = (b.name ?? "").trim();
    const slug = result.slug;
    const ownerEmail = (b.ownerEmail ?? "").trim().toLowerCase();
    await logAudit(req, "channel.onboard", "channel", result.id, {
      name, slug, ownerEmail, owner: result.change.status,
    });
    ok(res, { id: result.id, slug, owner: result.change.status, ownerEmail }, 201);
  })
);

// ── review, suspension and the non-payment rule ──────────────────────────
// POST /api/admin/channels/:id/review  { decision: "approve" | "changes", note? }
router.post(
  "/channels/:id/review",
  superOnly,
  asyncHandler(async (req: AuthedRequest, res) => {
    const { decision, note } = (req.body ?? {}) as { decision?: string; note?: string };
    if (decision !== "approve" && decision !== "changes") throw badRequest("decision must be approve or changes");
    const cleanNote = (note ?? "").trim().slice(0, 1000);
    if (decision === "changes" && !cleanNote) throw badRequest("Say what needs to change", "NOTE_REQUIRED");
    const { rows } = await query<{ name: string; slug: string }>(
      decision === "approve"
        ? `UPDATE channels SET review_status = 'approved', approved_at = NOW(), updated_at = NOW()
            WHERE id = $1 AND review_status <> 'approved' RETURNING name, slug`
        : `UPDATE channels SET review_status = 'draft', submitted_at = NULL, updated_at = NOW()
            WHERE id = $1 AND review_status = 'submitted' RETURNING name, slug`,
      [req.params.id]
    );
    if (!rows[0]) throw notFound("Channel not found or not waiting for review");
    const team = await channelTeamEmails(req.params.id);
    const m =
      decision === "approve"
        ? channelApprovedEmail(rows[0].name, `${env.FRONTEND_URL}/live/${rows[0].slug}`)
        : channelChangesRequestedEmail(rows[0].name, cleanNote, `${env.FRONTEND_URL}/studio/channels/${req.params.id}`);
    for (const email of team) await sendEmail(email, m.subject, m.html, m.text);
    if (decision === "approve") await setPlayout(req.params.id, "start");
    await logAudit(req, `channel.review.${decision}`, "channel", req.params.id, { note: cleanNote || null });
    ok(res, { decision });
  })
);

// POST /api/admin/channels/:id/suspend  { reason, note? }
router.post(
  "/channels/:id/suspend",
  superOnly,
  asyncHandler(async (req: AuthedRequest, res) => {
    const { reason, note } = (req.body ?? {}) as { reason?: string; note?: string };
    if (!["non_payment", "content", "terms", "other"].includes(reason ?? "")) {
      throw badRequest("Pick a reason", "BAD_REASON");
    }
    const cleanNote = (note ?? "").trim().slice(0, 1000) || null;
    const exists = await query("SELECT 1 FROM channels WHERE id = $1", [req.params.id]);
    if (!exists.rowCount) throw notFound("Channel not found");
    const changed = await suspendChannel(req.params.id, reason as SuspensionReason, cleanNote, req.user!.id);
    if (!changed) throw badRequest("That channel is already suspended", "ALREADY_SUSPENDED");
    await logAudit(req, "channel.suspend", "channel", req.params.id, { reason, note: cleanNote });
    ok(res, { suspended: true });
  })
);

// POST /api/admin/channels/:id/unsuspend
router.post(
  "/channels/:id/unsuspend",
  superOnly,
  asyncHandler(async (req: AuthedRequest, res) => {
    const changed = await unsuspendChannel(req.params.id);
    if (!changed) throw badRequest("That channel isn't suspended", "NOT_SUSPENDED");
    await logAudit(req, "channel.unsuspend", "channel", req.params.id);
    ok(res, { suspended: false });
  })
);

// GET/PUT /api/admin/settings/non-payment  { action: "downgrade" | "suspend" }
router.get(
  "/settings/non-payment",
  asyncHandler(async (_req, res) => {
    ok(res, { action: await getNonPaymentAction(), graceDays: PAYMENT_GRACE_DAYS });
  })
);
router.put(
  "/settings/non-payment",
  superOnly,
  asyncHandler(async (req: AuthedRequest, res) => {
    const action = (req.body?.action as string) ?? "";
    if (action !== "downgrade" && action !== "suspend") throw badRequest("action must be downgrade or suspend");
    await query(
      `INSERT INTO network_settings (key, value, updated_by, updated_at)
       VALUES ('non_payment_action', $1, $2, NOW())
       ON CONFLICT (key) DO UPDATE SET value = $1, updated_by = $2, updated_at = NOW()`,
      [action, req.user!.id]
    );
    await logAudit(req, "settings.non_payment", "setting", "non_payment_action", { action });
    ok(res, { action, graceDays: PAYMENT_GRACE_DAYS });
  })
);

router.patch(
  "/channels/:id",
  asyncHandler(async (req: AuthedRequest, res) => {
    const { name, genre, description, status, requiresPremium } = req.body as {
      name?: string; genre?: string; description?: string; status?: string; requiresPremium?: boolean;
    };
    const { rows } = await query(
      `UPDATE channels SET
         name=COALESCE($1,name), genre=COALESCE($2,genre), description=COALESCE($3,description),
         status=COALESCE($4,status)::channel_status, requires_premium=COALESCE($5,requires_premium),
         updated_at=NOW()
       WHERE id=$6 RETURNING id, name, status`,
      [name ?? null, genre ?? null, description ?? null, status ?? null, requiresPremium ?? null, req.params.id]
    );
    if (!rows[0]) throw notFound("Channel not found");
    await logAudit(req, "channel.update", "channel", req.params.id, req.body);
    ok(res, { channel: rows[0] });
  })
);

// POST /api/admin/channels/:id/role — make it the main channel, or switch it
// between a 24-hour live channel, a playlist channel and an on-demand channel.
router.post(
  "/channels/:id/role",
  asyncHandler(async (req: AuthedRequest, res) => {
    const { isMain, mode } = req.body as { isMain?: boolean; mode?: string };
    if (mode !== undefined && !["live", "on_demand", "playlist"].includes(mode)) throw badRequest("mode must be live, on_demand or playlist");
    const cur = await query<{ slug: string; is_main: boolean; mode: string; plan: ChannelPlan; is_network: boolean }>(
      "SELECT slug, is_main, mode, plan, is_network FROM channels WHERE id=$1", [req.params.id]
    );
    const c = cur.rows[0];
    if (!c) throw notFound("Channel not found");
    const nextMode = mode ?? c.mode;
    const nextMain = isMain ?? c.is_main;
    if (nextMode === "live" && c.mode !== "live" && !nextMain && !planAllows(c.plan, c.is_network, "live")) {
      throw badRequest(
        "A live channel comes with Channel Pro. Upgrade it, comp it in Billing, or mark it as a network channel.",
        "PLAN_REQUIRED"
      );
    }
    if (nextMain && nextMode !== "live") throw badRequest("The main channel has to be a live channel", "MAIN_MUST_BE_LIVE");
    if (nextMain && !c.is_main) await query("UPDATE channels SET is_main=false WHERE is_main");
    // A playlist channel's clock starts the moment it becomes one.
    await query(
      `UPDATE channels SET is_main=$2, mode=$3, updated_at=NOW(),
              playlist_started_at = CASE WHEN $4 THEN NOW() ELSE playlist_started_at END
        WHERE id=$1`,
      [req.params.id, nextMain, nextMode, nextMode === "playlist" && c.mode !== "playlist"]
    );
    // Start or stop its 24-hour stream to match (only live channels have one).
    if (nextMode !== c.mode && (nextMode === "live" || c.mode === "live")) {
      await redisClient.publish(
        "apex:playout:control",
        JSON.stringify({ action: nextMode === "live" ? "start" : "stop", channelId: req.params.id, slug: c.slug })
      );
    }
    await logAudit(req, "channel.role", "channel", req.params.id, { isMain: nextMain, mode: nextMode });
    ok(res, { channel: { id: req.params.id, is_main: nextMain, mode: nextMode } });
  })
);

// POST /api/admin/channels/:id/network { isNetwork } — run by Influence TV
// itself: every feature, no plan or bill. Turning it off puts the channel on
// its plan (a Partner channel that was live becomes a playlist channel).
router.post(
  "/channels/:id/network",
  superOnly,
  asyncHandler(async (req: AuthedRequest, res) => {
    const isNetwork = (req.body as { isNetwork?: unknown })?.isNetwork;
    if (!isUuid(req.params.id)) throw notFound("Channel not found");
    if (typeof isNetwork !== "boolean") throw badRequest("isNetwork must be true or false");
    const r = await query("UPDATE channels SET is_network = $2, updated_at = NOW() WHERE id = $1", [req.params.id, isNetwork]);
    if (!r.rowCount) throw notFound("Channel not found");
    const movedToPlaylist = isNetwork ? false : await enforcePlanLimits(req.params.id);
    await logAudit(req, "channel.network", "channel", req.params.id, { isNetwork });
    ok(res, { isNetwork, movedToPlaylist });
  })
);

router.delete(
  "/channels/:id",
  superOnly,
  asyncHandler(async (req: AuthedRequest, res) => {
    const r = await query("DELETE FROM channels WHERE id=$1", [req.params.id]);
    if (!r.rowCount) throw notFound("Channel not found");
    await logAudit(req, "channel.delete", "channel", req.params.id);
    ok(res, { success: true });
  })
);

// Emergency: kill a live stream. Publishes to a channel the playout process
// can subscribe to; also flips status + notifies admins.
router.post(
  "/channels/:id/kill",
  asyncHandler(async (req: AuthedRequest, res) => {
    await query("UPDATE channels SET status='offline' WHERE id=$1", [req.params.id]);
    await redisClient.publish("apex:kill-stream", req.params.id);
    try {
      getIo().to(rooms.admin()).emit("stream-killed", { channelId: req.params.id });
    } catch { /* socket optional */ }
    await logAudit(req, "channel.kill", "channel", req.params.id);
    ok(res, { success: true });
  })
);

// Playout control plane: publish start/stop/restart to the playout process.
router.post(
  "/channels/:id/playout",
  asyncHandler(async (req: AuthedRequest, res) => {
    const action = (req.body?.action as string) ?? "";
    if (!["start", "stop", "restart"].includes(action)) {
      throw badRequest("action must be start | stop | restart");
    }
    const ch = await query<{ slug: string }>("SELECT slug FROM channels WHERE id=$1", [req.params.id]);
    if (!ch.rows[0]) throw notFound("Channel not found");
    await redisClient.publish(
      "apex:playout:control",
      JSON.stringify({ action, channelId: req.params.id, slug: ch.rows[0].slug })
    );
    await logAudit(req, `channel.playout.${action}`, "channel", req.params.id);
    ok(res, { success: true, action });
  })
);

// GET /api/admin/playout/status — per-channel playout heartbeats (Redis).
router.get(
  "/playout/status",
  asyncHandler(async (_req, res) => {
    const keys = await redisClient.keys("playout:heartbeat:*");
    const channels = await Promise.all(
      keys.map(async (k) => {
        const raw = await redisClient.get(k);
        const hb = raw ? (JSON.parse(raw) as { running: boolean; itemId: string | null; ts: number }) : null;
        return {
          channelId: k.replace("playout:heartbeat:", ""),
          running: hb?.running ?? false,
          itemId: hb?.itemId ?? null,
          lastSeenMs: hb ? Date.now() - hb.ts : null,
        };
      })
    );
    ok(res, { channels });
  })
);

// ─────────────────────── filler playlists ───────────────────────
// Curated playlists consumed by PlayoutEngine.pickFiller via
// channels.filler_playlist_id. Invalid video ids are silently dropped by the
// INSERT..SELECT join; premium exclusion happens at playout time.

router.get(
  "/playlists",
  asyncHandler(async (_req, res) => {
    const { rows } = await query(
      `SELECT p.id, p.name, p.created_at, COUNT(pi.id)::int AS item_count
       FROM playlists p
       LEFT JOIN playlist_items pi ON pi.playlist_id = p.id
       GROUP BY p.id ORDER BY p.created_at DESC`
    );
    ok(res, { playlists: rows });
  })
);

router.get(
  "/playlists/:id",
  asyncHandler(async (req, res) => {
    const { rows: pl } = await query("SELECT id, name, created_at FROM playlists WHERE id=$1", [req.params.id]);
    if (!pl[0]) throw notFound("playlist not found");
    const { rows: items } = await query(
      `SELECT pi.video_id, pi.position, v.title, v.duration_seconds, v.status,
              v.is_premium, v.is_patron_exclusive
       FROM playlist_items pi JOIN videos v ON v.id = pi.video_id
       WHERE pi.playlist_id = $1 ORDER BY pi.position ASC`,
      [req.params.id]
    );
    ok(res, { playlist: pl[0], items });
  })
);

async function replacePlaylistItems(playlistId: string, videoIds: string[]): Promise<void> {
  await query("DELETE FROM playlist_items WHERE playlist_id=$1", [playlistId]);
  if (videoIds.length === 0) return;
  await query(
    `INSERT INTO playlist_items (playlist_id, video_id, position)
     SELECT $1, v.id, x.ord - 1
     FROM unnest($2::uuid[]) WITH ORDINALITY AS x(vid, ord)
     JOIN videos v ON v.id = x.vid
     ON CONFLICT (playlist_id, video_id) DO NOTHING`,
    [playlistId, videoIds]
  );
}

router.post(
  "/playlists",
  asyncHandler(async (req: AuthedRequest, res) => {
    const { name, videoIds } = req.body as { name?: string; videoIds?: string[] };
    if (!name?.trim()) throw badRequest("name required");
    const { rows } = await query<{ id: string }>(
      "INSERT INTO playlists (name, created_by) VALUES ($1,$2) RETURNING id",
      [name.trim(), req.user!.id]
    );
    await replacePlaylistItems(rows[0].id, Array.isArray(videoIds) ? videoIds : []);
    await logAudit(req, "playlist.create", "playlist", rows[0].id, { name, count: videoIds?.length ?? 0 });
    ok(res, { id: rows[0].id }, 201);
  })
);

router.put(
  "/playlists/:id",
  asyncHandler(async (req: AuthedRequest, res) => {
    const { name, videoIds } = req.body as { name?: string; videoIds?: string[] };
    const { rows } = await query<{ id: string }>(
      "UPDATE playlists SET name=COALESCE($1,name) WHERE id=$2 RETURNING id",
      [name?.trim() || null, req.params.id]
    );
    if (!rows[0]) throw notFound("playlist not found");
    if (Array.isArray(videoIds)) await replacePlaylistItems(req.params.id, videoIds);
    await logAudit(req, "playlist.update", "playlist", req.params.id, { name, count: videoIds?.length });
    ok(res, { id: req.params.id });
  })
);

router.delete(
  "/playlists/:id",
  asyncHandler(async (req: AuthedRequest, res) => {
    // channels.filler_playlist_id has ON DELETE SET NULL — channels fall back
    // to the free-content filler pool.
    const { rowCount } = await query("DELETE FROM playlists WHERE id=$1", [req.params.id]);
    if (!rowCount) throw notFound("playlist not found");
    await logAudit(req, "playlist.delete", "playlist", req.params.id);
    ok(res, { success: true });
  })
);

router.post(
  "/channels/:id/filler",
  asyncHandler(async (req: AuthedRequest, res) => {
    const { playlistId } = req.body as { playlistId?: string | null };
    if (playlistId) {
      const { rows } = await query("SELECT id FROM playlists WHERE id=$1", [playlistId]);
      if (!rows[0]) throw badRequest("unknown playlist");
    }
    const { rows } = await query<{ id: string }>(
      "UPDATE channels SET filler_playlist_id=$1, updated_at=NOW() WHERE id=$2 RETURNING id",
      [playlistId ?? null, req.params.id]
    );
    if (!rows[0]) throw notFound("channel not found");
    await logAudit(req, "channel.filler", "channel", req.params.id, { playlistId: playlistId ?? null });
    ok(res, { success: true });
  })
);

// ─────────────────────── users ───────────────────────
router.get(
  "/users",
  superOnly,
  asyncHandler(async (req, res) => {
    const p = parsePagination(req.query);
    const search = (req.query.search as string) ?? "";
    const role = req.query.role as string | undefined;
    const plan = req.query.plan as string | undefined;
    const conds: string[] = [];
    const params: unknown[] = [];
    if (search) {
      params.push(`%${search}%`);
      conds.push(`(email ILIKE $${params.length} OR display_name ILIKE $${params.length} OR username ILIKE $${params.length})`);
    }
    if (role) { params.push(role); conds.push(`role=$${params.length}::user_role`); }
    if (plan) { params.push(plan); conds.push(`subscription_plan=$${params.length}::subscription_plan`); }
    const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
    const countParams = [...params];
    params.push(p.limit, p.offset);
    const items = await query(
      `SELECT id, email, display_name, username, role, subscription_plan, is_active,
              suspended_until, last_login_at, created_at
       FROM users ${where} ORDER BY created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    const count = await query<{ n: string }>(`SELECT COUNT(*)::int AS n FROM users ${where}`, countParams);
    ok(res, paginate(items.rows, Number(count.rows[0].n), p));
  })
);

router.patch(
  "/users/:id",
  superOnly,
  asyncHandler(async (req: AuthedRequest, res) => {
    const { role, plan } = req.body as { role?: string; plan?: string };
    const { rows } = await query(
      `UPDATE users SET role=COALESCE($1,role)::user_role,
         subscription_plan=COALESCE($2,subscription_plan)::subscription_plan, updated_at=NOW()
       WHERE id=$3 RETURNING id, role, subscription_plan`,
      [role ?? null, plan ?? null, req.params.id]
    );
    if (!rows[0]) throw notFound("User not found");
    await clearUserCache(req.params.id);
    await logAudit(req, "user.update", "user", req.params.id, req.body);
    ok(res, { user: rows[0] });
  })
);

router.post(
  "/users/:id/suspend",
  superOnly,
  asyncHandler(async (req: AuthedRequest, res) => {
    const { reason, until } = req.body as { reason?: string; until?: string };
    await query(
      `UPDATE users SET suspended_at=NOW(), suspended_reason=$1,
         suspended_until=$2, is_active=false WHERE id=$3`,
      [reason ?? null, until ?? null, req.params.id]
    );
    await clearUserCache(req.params.id);
    await query("DELETE FROM sessions WHERE user_id=$1", [req.params.id]);
    await logAudit(req, "user.suspend", "user", req.params.id, { reason, until });
    ok(res, { success: true });
  })
);

router.post(
  "/users/:id/unsuspend",
  superOnly,
  asyncHandler(async (req: AuthedRequest, res) => {
    await query(
      "UPDATE users SET suspended_at=NULL, suspended_reason=NULL, suspended_until=NULL, is_active=true WHERE id=$1",
      [req.params.id]
    );
    await clearUserCache(req.params.id);
    await logAudit(req, "user.unsuspend", "user", req.params.id);
    ok(res, { success: true });
  })
);

// ─────────────────────── content moderation ───────────────────────
router.get(
  "/videos",
  asyncHandler(async (req, res) => {
    const p = parsePagination(req.query);
    const status = req.query.status as string | undefined;
    const params: unknown[] = [];
    let where = "";
    // "review" = finished videos the automatic content check is holding back.
    if (status === "review") where = `WHERE v.status='rejected' AND v.rejection_reason LIKE 'needs review%'`;
    else if (status) { params.push(status); where = `WHERE v.status=$1::video_status`; }
    params.push(p.limit, p.offset);
    const items = await query(
      `SELECT v.id, v.title, v.status, v.type, v.rating, v.view_count, v.created_at,
              v.duration_seconds, v.is_vertical, v.rejection_reason, v.release_at, v.import_error,
              (v.hls_url IS NOT NULL OR v.youtube_video_id IS NOT NULL) AS playable,
              u.display_name AS creator_name
       FROM videos v JOIN users u ON u.id=v.creator_id ${where}
       ORDER BY v.created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    const count = await query<{ n: string }>(
      `SELECT COUNT(*)::int AS n FROM videos v ${where}`,
      status && status !== "review" ? [status] : []
    );
    ok(res, paginate(items.rows, Number(count.rows[0].n), p));
  })
);

router.patch(
  "/videos/:id/approve",
  asyncHandler(async (req: AuthedRequest, res) => {
    // Approving is a moderation decision. It can't make a video playable
    // before processing has produced something to play.
    // A video waiting for its release goes out properly (new-episode alerts).
    const held = await query("SELECT 1 FROM videos WHERE id = $1 AND status = 'scheduled'", [req.params.id]);
    if (held.rowCount && (await releaseNow(req.params.id))) {
      await logAudit(req, "video.release", "video", req.params.id);
      return ok(res, { success: true });
    }
    const r = await query(
      `UPDATE videos SET status='ready', rejection_reason=NULL, hold_release=FALSE, release_at=NULL,
              published_at=COALESCE(published_at, NOW())
        WHERE id=$1 AND (hls_url IS NOT NULL OR youtube_video_id IS NOT NULL)`,
      [req.params.id]
    );
    if (!r.rowCount) throw badRequest("This video hasn\u2019t finished processing yet", "NOT_PROCESSED");
    await logAudit(req, "video.approve", "video", req.params.id);
    ok(res, { success: true });
  })
);

router.patch(
  "/videos/:id/reject",
  asyncHandler(async (req: AuthedRequest, res) => {
    const { reason } = req.body as { reason?: string };
    await query("UPDATE videos SET status='rejected', rejection_reason=$1 WHERE id=$2", [
      reason ?? "policy violation", req.params.id,
    ]);
    await logAudit(req, "video.reject", "video", req.params.id, { reason });
    ok(res, { success: true });
  })
);

router.get(
  "/products",
  asyncHandler(async (req, res) => {
    const p = parsePagination(req.query);
    const status = req.query.status as string | undefined;
    const params: unknown[] = [];
    let where = "";
    if (status) { params.push(status); where = "WHERE p.status=$1"; }
    params.push(p.limit, p.offset);
    const items = await query(
      `SELECT p.id, p.title, p.status, p.base_price_cents, p.created_at, u.display_name AS seller_name
       FROM products p JOIN users u ON u.id=p.seller_id ${where}
       ORDER BY p.created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    const count = await query<{ n: string }>(
      `SELECT COUNT(*)::int AS n FROM products p ${where}`,
      status ? [status] : []
    );
    ok(res, paginate(items.rows, Number(count.rows[0].n), p));
  })
);

router.patch(
  "/products/:id/approve",
  asyncHandler(async (req: AuthedRequest, res) => {
    await query("UPDATE products SET status='approved' WHERE id=$1", [req.params.id]);
    await logAudit(req, "product.approve", "product", req.params.id);
    ok(res, { success: true });
  })
);

router.patch(
  "/products/:id/reject",
  asyncHandler(async (req: AuthedRequest, res) => {
    const { reason } = req.body as { reason?: string };
    await query("UPDATE products SET status='rejected', rejection_reason=$1 WHERE id=$2", [
      reason ?? "policy violation", req.params.id,
    ]);
    await logAudit(req, "product.reject", "product", req.params.id, { reason });
    ok(res, { success: true });
  })
);

// ─────────────────────── DMCA ───────────────────────
router.get(
  "/dmca",
  asyncHandler(async (req, res) => {
    const p = parsePagination(req.query);
    const status = req.query.status as string | undefined;
    const params: unknown[] = [];
    let where = "";
    if (status) { params.push(status); where = "WHERE status=$1::dmca_status"; }
    params.push(p.limit, p.offset);
    const items = await query(
      `SELECT id, reporter_name, claimed_work_title, infringing_content_url, infringing_video_id,
              status, received_at
       FROM dmca_notices ${where} ORDER BY received_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    const count = await query<{ n: string }>(
      `SELECT COUNT(*)::int AS n FROM dmca_notices ${where}`,
      status ? [status] : []
    );
    ok(res, paginate(items.rows, Number(count.rows[0].n), p));
  })
);

router.patch(
  "/dmca/:id/action",
  asyncHandler(async (req: AuthedRequest, res) => {
    const { action, notes } = req.body as {
      action: "remove" | "restore" | "reject";
      notes?: string;
    };
    const notice = await query<{ infringing_video_id: string | null }>(
      "SELECT infringing_video_id FROM dmca_notices WHERE id=$1",
      [req.params.id]
    );
    if (!notice.rows[0]) throw notFound("Notice not found");

    if (action === "remove" && notice.rows[0].infringing_video_id) {
      await query(
        "UPDATE videos SET status='rejected', rejection_reason='DMCA takedown' WHERE id=$1",
        [notice.rows[0].infringing_video_id]
      );
      await query("DELETE FROM schedule WHERE video_id=$1", [notice.rows[0].infringing_video_id]);
    }
    if (action === "restore" && notice.rows[0].infringing_video_id) {
      await query("UPDATE videos SET status='ready', rejection_reason=NULL WHERE id=$1", [
        notice.rows[0].infringing_video_id,
      ]);
    }

    const newStatus = action === "reject" ? "rejected" : action === "restore" ? "resolved" : "actioned";
    await query(
      `UPDATE dmca_notices SET status=$1::dmca_status, actioned_at=NOW(), actioned_by=$2, notes=$3 WHERE id=$4`,
      [newStatus, req.user!.id, notes ?? null, req.params.id]
    );
    await logAudit(req, `dmca.${action}`, "dmca", req.params.id, { notes });
    ok(res, { success: true });
  })
);

// ─────────────────────── revenue ───────────────────────
router.get(
  "/revenue",
  superOnly,
  asyncHandler(async (_req, res) => {
    const [mrr, byStream, payouts, adRev, subsByPlan, gmv, churn] = await Promise.all([
      query<{ mrr: string }>(
        `SELECT COALESCE(SUM(CASE WHEN plan='premium' THEN 1499 WHEN plan='ultra' THEN 2499 ELSE 0 END),0) AS mrr
         FROM subscriptions WHERE status='active'`
      ),
      query(
        `SELECT source, COALESCE(SUM(platform_fee_cents),0) AS platform_fees, COALESCE(SUM(gross_cents),0) AS gross
         FROM creator_earnings GROUP BY source`
      ),
      query<{ total: string }>(
        "SELECT COALESCE(SUM(amount_cents),0) AS total FROM payouts WHERE status IN ('processing','paid')"
      ),
      query<{ total: string; impressions: string }>(
        "SELECT COALESCE(SUM(revenue_cents),0) AS total, COALESCE(SUM(impressions),0) AS impressions FROM ad_impressions"
      ),
      query("SELECT plan, COUNT(*)::int AS count FROM subscriptions WHERE status='active' GROUP BY plan"),
      query<{ total: string }>("SELECT COALESCE(SUM(subtotal_cents),0) AS total FROM orders WHERE status='paid'"),
      query<{ n: string }>("SELECT COUNT(*)::int AS n FROM subscriptions WHERE status='cancelled' AND cancelled_at > NOW() - interval '30 days'"),
    ]);
    ok(res, {
      mrrCents: Number(mrr.rows[0].mrr),
      byStream: byStream.rows,
      totalPayoutsCents: Number(payouts.rows[0].total),
      adRevenueCents: Number(adRev.rows[0].total),
      adImpressions: Number(adRev.rows[0].impressions),
      activeSubsByPlan: subsByPlan.rows,
      gmvCents: Number(gmv.rows[0].total),
      churn30: Number(churn.rows[0].n),
    });
  })
);

// ─────────────────────── audit log ───────────────────────
router.get(
  "/audit",
  superOnly,
  asyncHandler(async (req, res) => {
    const p = parsePagination(req.query);
    const action = req.query.action as string | undefined;
    const params: unknown[] = [];
    let where = "";
    if (action) { params.push(`${action}%`); where = "WHERE a.action LIKE $1"; }
    params.push(p.limit, p.offset);
    const items = await query(
      `SELECT a.id, a.action, a.target_type, a.target_id, a.created_at, u.display_name AS admin_name
       FROM audit_log a LEFT JOIN users u ON u.id=a.admin_id ${where}
       ORDER BY a.created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    const count = await query<{ n: string }>(
      `SELECT COUNT(*)::int AS n FROM audit_log a ${where}`,
      action ? [`${action}%`] : []
    );
    ok(res, paginate(items.rows, Number(count.rows[0].n), p));
  })
);

// ─────────────────────── haggle ───────────────────────
router.get(
  "/haggle",
  asyncHandler(async (req, res) => {
    const p = parsePagination(req.query);
    const items = await query(
      `SELECT a.id, a.title, a.status, a.current_bid_cents, a.final_price_cents, a.created_at,
              su.username AS seller, pr.title AS product,
              (SELECT COUNT(*)::int FROM haggle_bids b WHERE b.auction_id=a.id) AS bid_count
       FROM haggle_auctions a
       JOIN users su ON su.id=a.seller_id
       JOIN products pr ON pr.id=a.product_id
       ORDER BY a.created_at DESC LIMIT $1 OFFSET $2`,
      [p.limit, p.offset]
    );
    const count = await query<{ n: string }>("SELECT COUNT(*)::int AS n FROM haggle_auctions", []);
    ok(res, paginate(items.rows, Number(count.rows[0].n), p));
  })
);

router.post(
  "/haggle/:id/cancel",
  asyncHandler(async (req, res) => {
    await cancelAuction(req.params.id, "admin_cancelled");
    ok(res, { cancelled: true });
  })
);

router.get(
  "/haggle/stats",
  asyncHandler(async (_req, res) => {
    const { rows } = await query<{
      total: string;
      sold: string;
      gmv: string;
      avg_price: string;
    }>(
      `SELECT COUNT(*) AS total,
              COUNT(*) FILTER (WHERE status='sold') AS sold,
              COALESCE(SUM(final_price_cents) FILTER (WHERE status='sold'),0) AS gmv,
              COALESCE(AVG(final_price_cents) FILTER (WHERE status='sold'),0) AS avg_price
       FROM haggle_auctions`
    );
    const r = rows[0];
    const total = Number(r.total);
    const sold = Number(r.sold);
    ok(res, {
      totalAuctions: total,
      totalGmvCents: Number(r.gmv),
      avgPriceCents: Math.round(Number(r.avg_price)),
      winRate: total ? Math.round((sold / total) * 100) : 0,
    });
  })
);

export default router;
