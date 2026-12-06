import { Router, type Router as ExpressRouter } from "express";
import { z } from "zod";
import { query, transaction } from "../config/database";
import { authenticate } from "../middleware/auth";
import {
  isNetworkStaff,
  isUuid,
  requireChannelAccess,
  type ChannelScopedRequest,
} from "../middleware/channelAccess";
import { badRequest, notFound } from "../middleware/errorHandler";
import { asyncHandler } from "../utils/asyncHandler";
import { paginate, parsePagination } from "../utils/pagination";
import { ok } from "../utils/response";
import { validateBody } from "../utils/validate";
import { addOrInviteToChannel, afterTeamChange } from "../services/channelTeam";
import type { AuthedRequest } from "../types";

/**
 * Channel self-service portal — lets the people who run a channel manage it
 * without the network admin console. Access is per channel (channel_members);
 * network staff can open any channel here too.
 *
 * Scheduling itself lives in routes/schedule.ts (same endpoints the admin
 * console uses), scoped by the same access check.
 */
const router: ExpressRouter = Router();
router.use(authenticate);

const anyMember = requireChannelAccess();
const ownerOnly = requireChannelAccess({ ownerOnly: true });

async function audit(
  req: AuthedRequest,
  action: string,
  channelId: string,
  data?: unknown
): Promise<void> {
  await query(
    `INSERT INTO audit_log (admin_id, action, target_type, target_id, new_values, ip_address, user_agent)
     VALUES ($1,$2,'channel',$3,$4,$5,$6)`,
    [
      req.user!.id, action, channelId, data ? JSON.stringify(data) : null,
      req.ip ?? null, req.headers["user-agent"] ?? null,
    ]
  ).catch(() => undefined);
}

const CHANNEL_COLUMNS = `c.id, c.name, c.slug, c.description, c.genre, c.status,
  c.artwork_url, c.banner_url, c.viewer_count, c.requires_premium, c.hls_output_url`;

// GET /api/portal/channels — channels the caller runs (staff: all of them).
router.get(
  "/channels",
  asyncHandler(async (req: AuthedRequest, res) => {
    const staff = isNetworkStaff(req.user!);
    const { rows } = staff
      ? await query(
          `SELECT ${CHANNEL_COLUMNS}, 'staff' AS access FROM channels c ORDER BY c.name`
        )
      : await query(
          `SELECT ${CHANNEL_COLUMNS}, m.role AS access
           FROM channel_members m JOIN channels c ON c.id = m.channel_id
           WHERE m.user_id = $1 ORDER BY c.name`,
          [req.user!.id]
        );
    ok(res, { channels: rows });
  })
);

// GET /api/portal/channels/:channelId — one channel + what is on now/next.
router.get(
  "/channels/:channelId",
  anyMember,
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    const channelId = req.params.channelId;
    const [channel, upNext, counts] = await Promise.all([
      query(`SELECT ${CHANNEL_COLUMNS} FROM channels c WHERE c.id = $1`, [channelId]),
      query(
        `SELECT id, title, start_time, end_time, is_ad_break FROM schedule
         WHERE channel_id = $1 AND end_time > NOW() ORDER BY start_time ASC LIMIT 5`,
        [channelId]
      ),
      query<{ scheduled_until: Date | null; upcoming: string }>(
        `SELECT MAX(end_time) AS scheduled_until, COUNT(*) AS upcoming FROM schedule
         WHERE channel_id = $1 AND end_time > NOW()`,
        [channelId]
      ),
    ]);
    ok(res, {
      channel: channel.rows[0],
      access: req.channelAccess,
      upNext: upNext.rows,
      // When the programmed schedule runs out — after this the channel falls
      // back to filler, so it is the number an owner most needs to see.
      scheduledUntil: counts.rows[0]?.scheduled_until ?? null,
      upcomingCount: Number(counts.rows[0]?.upcoming ?? 0),
    });
  })
);

const httpsUrl = z
  .string()
  .trim()
  .max(500)
  .url()
  .refine((u) => u.startsWith("https://"), "Must be an https:// URL");

const updateChannelSchema = z
  .object({
    name: z.string().trim().min(2).max(255).optional(),
    description: z.string().trim().max(2000).optional(),
    genre: z.string().trim().max(100).optional(),
    artworkUrl: httpsUrl.nullable().optional(),
    bannerUrl: httpsUrl.nullable().optional(),
  })
  .strict();

// PATCH /api/portal/channels/:channelId — presentation only. Slug, status,
// Premium gating and stream settings stay with network admins.
router.patch(
  "/channels/:channelId",
  anyMember,
  validateBody(updateChannelSchema),
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    const b = req.body as z.infer<typeof updateChannelSchema>;
    const sets: string[] = [];
    const vals: unknown[] = [];
    const set = (col: string, v: unknown) => {
      vals.push(v);
      sets.push(`${col} = $${vals.length}`);
    };
    if (b.name !== undefined) set("name", b.name);
    if (b.description !== undefined) set("description", b.description);
    if (b.genre !== undefined) set("genre", b.genre);
    if (b.artworkUrl !== undefined) set("artwork_url", b.artworkUrl);
    if (b.bannerUrl !== undefined) set("banner_url", b.bannerUrl);
    if (sets.length === 0) throw badRequest("Nothing to update");

    vals.push(req.params.channelId);
    const { rows } = await query(
      `UPDATE channels c SET ${sets.join(", ")}, updated_at = NOW()
       WHERE c.id = $${vals.length} RETURNING ${CHANNEL_COLUMNS}`,
      vals
    );
    await audit(req, "portal.channel.update", req.params.channelId, b);
    ok(res, { channel: rows[0] });
  })
);

// GET /api/portal/channels/:channelId/library?status=ready&page=&limit=
// Every video uploaded by a member of this channel, in any state, so the team
// can see what is still processing or was rejected — not just what can air.
router.get(
  "/channels/:channelId/library",
  anyMember,
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    const { page, limit, offset } = parsePagination(req.query);
    const STATUSES = ["uploading", "processing", "ready", "failed", "rejected"];
    const status = STATUSES.includes(req.query.status as string)
      ? (req.query.status as string)
      : null;

    const where = `FROM videos v
       JOIN channel_members m ON m.user_id = v.creator_id AND m.channel_id = $1
       WHERE ($2::video_status IS NULL OR v.status = $2::video_status)`;
    const [items, total] = await Promise.all([
      query(
        `SELECT v.id, v.title, v.status, v.rejection_reason, v.duration_seconds,
                v.thumbnail_url, v.type, v.created_at,
                u.display_name AS uploaded_by
         ${where.replace("WHERE", "JOIN users u ON u.id = v.creator_id WHERE")}
         ORDER BY v.created_at DESC LIMIT $3 OFFSET $4`,
        [req.params.channelId, status, limit, offset]
      ),
      query<{ n: string }>(`SELECT COUNT(*) AS n ${where}`, [req.params.channelId, status]),
    ]);
    ok(res, paginate(items.rows, Number(total.rows[0].n), { page, limit, offset }));
  })
);

// GET /api/portal/channels/:channelId/members — the team plus pending invites.
router.get(
  "/channels/:channelId/members",
  anyMember,
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    const [members, invites] = await Promise.all([
      query(
        `SELECT u.id, u.email, u.display_name, u.avatar_url, m.role, m.created_at
         FROM channel_members m JOIN users u ON u.id = m.user_id
         WHERE m.channel_id = $1
         ORDER BY (m.role = 'owner') DESC, m.created_at ASC`,
        [req.params.channelId]
      ),
      query(
        `SELECT id, email, role, created_at FROM channel_invites
         WHERE channel_id = $1 ORDER BY created_at ASC`,
        [req.params.channelId]
      ),
    ]);
    ok(res, { members: members.rows, invites: invites.rows });
  })
);

const addMemberSchema = z
  .object({
    email: z.string().trim().toLowerCase().email(),
    role: z.enum(["owner", "manager"]).default("manager"),
  })
  .strict();

// POST /api/portal/channels/:channelId/members — owner / super_admin only.
// An existing account joins immediately; an unknown email gets an invite that
// is claimed automatically when that person signs up and verifies.
router.post(
  "/channels/:channelId/members",
  ownerOnly,
  validateBody(addMemberSchema),
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    const { email, role } = req.body as z.infer<typeof addMemberSchema>;
    const channelId = req.params.channelId;

    const { change, channelName } = await transaction(async (c) => {
      const ch = await c.query<{ name: string }>("SELECT name FROM channels WHERE id = $1", [
        channelId,
      ]);
      const result = await addOrInviteToChannel(c, {
        channelId, email, role, actorId: req.user!.id,
      });
      return { change: result, channelName: ch.rows[0]?.name ?? "your channel" };
    });
    await afterTeamChange(change, { email, role, channelName });

    await audit(req, `portal.channel.member_${change.status === "added" ? "add" : "invite"}`, channelId, {
      email, role, userId: change.userId, promotedToCreator: change.promotedToCreator,
    });
    ok(
      res,
      {
        status: change.status,
        member: { id: change.userId ?? null, email, role },
        promotedToCreator: change.promotedToCreator,
      },
      201
    );
  })
);

// DELETE /api/portal/channels/:channelId/invites/:inviteId — owner / super_admin.
router.delete(
  "/channels/:channelId/invites/:inviteId",
  ownerOnly,
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    const { channelId, inviteId } = req.params;
    if (!isUuid(inviteId)) throw notFound("Invite not found");
    const r = await query("DELETE FROM channel_invites WHERE id = $1 AND channel_id = $2", [
      inviteId, channelId,
    ]);
    if (!r.rowCount) throw notFound("Invite not found");
    await audit(req, "portal.channel.invite_cancel", channelId, { inviteId });
    ok(res, { success: true });
  })
);

// DELETE /api/portal/channels/:channelId/members/:userId — owner / super_admin.
router.delete(
  "/channels/:channelId/members/:userId",
  ownerOnly,
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    const { channelId, userId } = req.params;
    if (!isUuid(userId)) throw notFound("Member not found");

    await transaction(async (c) => {
      const member = await c.query<{ role: string }>(
        "SELECT role FROM channel_members WHERE channel_id = $1 AND user_id = $2 FOR UPDATE",
        [channelId, userId]
      );
      if (!member.rows[0]) throw notFound("Member not found");
      if (member.rows[0].role === "owner") {
        const owners = await c.query<{ n: string }>(
          "SELECT COUNT(*) AS n FROM channel_members WHERE channel_id = $1 AND role = 'owner'",
          [channelId]
        );
        if (Number(owners.rows[0].n) <= 1) {
          throw badRequest("A channel needs at least one owner", "LAST_OWNER");
        }
      }
      await c.query("DELETE FROM channel_members WHERE channel_id = $1 AND user_id = $2", [
        channelId, userId,
      ]);
    });
    // Their creator role and uploads are left alone: videos already scheduled
    // keep airing, but drop out of this channel's library for new scheduling.
    await audit(req, "portal.channel.member_remove", channelId, { userId });
    ok(res, { success: true });
  })
);

export default router;
