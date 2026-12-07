import { randomUUID } from "node:crypto";
import { lookup } from "node:dns/promises";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { Router, type Router as ExpressRouter } from "express";
import multer from "multer";
import { z } from "zod";
import { buckets, cdnUrl, spacesClient } from "../config/storage";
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
import {
  hasYouTubeApiKey,
  isYouTubeVideoId,
  lookupYouTubeLink,
  resolveForImport,
} from "../services/youtube";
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

// ── channel art ─────────────────────────────────────────────────────────────
// POST /api/portal/channels/:channelId/art/:kind   (kind: poster | banner)
// Either a file (multipart field "image") or { url } to copy an image that is
// already on the web. The image is stored with the network's own files, so it
// keeps working if the place it came from goes away.
const ART_TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const ART_MAX = 10 * 1024 * 1024;
const artUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: ART_MAX, files: 1 },
  fileFilter: (_req, file, cb) => cb(null, file.mimetype in ART_TYPES),
});

/** Fetch an image from a public https address (never a private or local one). */
async function fetchPublicImage(raw: string): Promise<{ bytes: Buffer; type: string }> {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw badRequest("That isn't a valid web address");
  }
  if (u.protocol !== "https:") throw badRequest("The address must start with https://");
  const addrs = await lookup(u.hostname, { all: true }).catch(() => []);
  const priv = (a: string) =>
    /^(10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.|::1$|f[cd][0-9a-f]{2}:|fe80:)/i.test(a);
  if (addrs.length === 0 || addrs.some((a) => priv(a.address))) throw badRequest("That address can't be reached");
  const r = await fetch(u, { redirect: "error", signal: AbortSignal.timeout(15_000) }).catch(() => null);
  if (!r?.ok) throw badRequest("Couldn't download an image from that address");
  const type = (r.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (!(type in ART_TYPES)) throw badRequest("That address isn't a JPG, PNG or WebP image");
  const bytes = Buffer.from(await r.arrayBuffer());
  if (bytes.length > ART_MAX) throw badRequest("Images can be up to 10 MB");
  return { bytes, type };
}

router.post(
  "/channels/:channelId/art/:kind",
  anyMember,
  artUpload.single("image"),
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    const kind = req.params.kind;
    if (kind !== "poster" && kind !== "banner") throw badRequest("kind must be poster or banner");
    let bytes: Buffer;
    let type: string;
    if (req.file) {
      bytes = req.file.buffer;
      type = req.file.mimetype;
    } else if (typeof req.body?.url === "string" && req.body.url.trim()) {
      ({ bytes, type } = await fetchPublicImage(req.body.url.trim()));
    } else {
      throw badRequest("Choose a JPG, PNG or WebP image up to 10 MB");
    }
    const key = `channel-art/${req.params.channelId}/${kind}-${randomUUID()}.${ART_TYPES[type]}`;
    await spacesClient.send(
      new PutObjectCommand({
        Bucket: buckets.videos,
        Key: key,
        Body: bytes,
        ContentType: type,
        ACL: "public-read",
        CacheControl: "public, max-age=31536000, immutable",
      })
    );
    const url = cdnUrl(key);
    const { rows } = await query(
      `UPDATE channels c SET ${kind === "poster" ? "artwork_url" : "banner_url"} = $1, updated_at = NOW()
       WHERE c.id = $2 RETURNING ${CHANNEL_COLUMNS}`,
      [url, req.params.channelId]
    );
    if (!rows[0]) throw notFound("Channel not found");
    ok(res, { url, channel: rows[0] }, 201);
  })
);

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
       WHERE (v.channel_id = $1 OR EXISTS (
                SELECT 1 FROM channel_members m
                WHERE m.user_id = v.creator_id AND m.channel_id = $1))
         AND ($2::video_status IS NULL OR v.status = $2::video_status)`;
    const [items, total] = await Promise.all([
      query(
        `SELECT v.id, v.title, v.status, v.rejection_reason, v.duration_seconds,
                v.thumbnail_url, v.type, v.created_at,
                v.youtube_video_id, v.youtube_channel_title, v.is_vertical,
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

// ─────────────────────── YouTube import ───────────────────────
// A YouTube video joins the library as a normal title that plays through
// YouTube's embedded player. See migrations/020 and services/youtube.ts.

const youtubeLookupSchema = z.object({ url: z.string().trim().min(5).max(500) }).strict();

// POST /api/portal/channels/:channelId/youtube/lookup — what a pasted link
// points at: one video, or the videos in a playlist / on a channel.
router.post(
  "/channels/:channelId/youtube/lookup",
  anyMember,
  validateBody(youtubeLookupSchema),
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    const { url } = req.body as z.infer<typeof youtubeLookupSchema>;
    const found = await lookupYouTubeLink(url);
    const { rows } = await query<{ youtube_video_id: string }>(
      `SELECT youtube_video_id FROM videos
       WHERE channel_id = $1 AND youtube_video_id = ANY($2::text[]) AND status = 'ready'`,
      [req.params.channelId, found.videos.map((v) => v.youtubeVideoId)]
    );
    const have = new Set(rows.map((r) => r.youtube_video_id));
    ok(res, {
      ...found,
      // Without a key YouTube gives no running time, so the importer types it.
      needsDuration: !hasYouTubeApiKey(),
      videos: found.videos.map((v) => ({ ...v, alreadyInLibrary: have.has(v.youtubeVideoId) })),
    });
  })
);

const youtubeImportSchema = z
  .object({
    videos: z
      .array(
        z
          .object({
            youtubeVideoId: z.string().refine(isYouTubeVideoId, "Invalid YouTube video id"),
            // Only used when the server has no API key to look the length up.
            durationSeconds: z.number().int().min(1).max(12 * 3600).optional(),
          })
          .strict()
      )
      .min(1)
      .max(200),
  })
  .strict();

// POST /api/portal/channels/:channelId/youtube/import — add the chosen videos
// to this channel's library. Titles, thumbnails and lengths come from YouTube,
// not from the request.
router.post(
  "/channels/:channelId/youtube/import",
  anyMember,
  validateBody(youtubeImportSchema),
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    const channelId = req.params.channelId;
    const { videos } = req.body as z.infer<typeof youtubeImportSchema>;
    const typedDuration = new Map(videos.map((v) => [v.youtubeVideoId, v.durationSeconds]));
    const resolved = await resolveForImport(videos.map((v) => v.youtubeVideoId));

    const imported: string[] = [];
    const skipped: Array<{ youtubeVideoId: string; title: string; reason: string }> = [];

    for (const v of resolved) {
      const duration = v.durationSeconds ?? typedDuration.get(v.youtubeVideoId) ?? null;
      if (!v.embeddable) {
        skipped.push({ youtubeVideoId: v.youtubeVideoId, title: v.title, reason: v.reason ?? "Can't be played here" });
        continue;
      }
      if (!duration) {
        skipped.push({ youtubeVideoId: v.youtubeVideoId, title: v.title, reason: "Length is required" });
        continue;
      }
      // A title removed earlier (status 'rejected') is brought back, not duplicated.
      const { rows } = await query<{ id: string; inserted: boolean }>(
        `INSERT INTO videos
           (creator_id, channel_id, title, type, status, duration_seconds, thumbnail_url,
            youtube_video_id, youtube_channel_title, is_vertical, published_at)
         VALUES ($1,$2,$3,'youtube_embed','ready',$4,$5,$6,$7,$8,NOW())
         ON CONFLICT (channel_id, youtube_video_id) WHERE youtube_video_id IS NOT NULL
         DO UPDATE SET status = 'ready', rejection_reason = NULL, title = EXCLUDED.title,
                       duration_seconds = EXCLUDED.duration_seconds,
                       thumbnail_url = EXCLUDED.thumbnail_url,
                       is_vertical = EXCLUDED.is_vertical, updated_at = NOW()
           WHERE videos.status <> 'ready'
         RETURNING id, (xmax = 0) AS inserted`,
        [
          req.user!.id, channelId, v.title.slice(0, 500), duration, v.thumbnailUrl,
          v.youtubeVideoId, v.channelTitle?.slice(0, 255) ?? null, v.vertical,
        ]
      );
      if (rows[0]) imported.push(rows[0].id);
      else skipped.push({ youtubeVideoId: v.youtubeVideoId, title: v.title, reason: "Already in your library" });
    }

    const missing = videos.length - resolved.length;
    if (imported.length > 0) {
      await audit(req, "portal.youtube.import", channelId, { count: imported.length });
    }
    ok(res, { imported: imported.length, videoIds: imported, skipped, notFound: Math.max(0, missing) });
  })
);

// DELETE /api/portal/channels/:channelId/youtube/:videoId — take a YouTube
// title out of the library. Anything still scheduled keeps its slot and airs
// as a slate, so removal is refused while it has upcoming airings.
router.delete(
  "/channels/:channelId/youtube/:videoId",
  anyMember,
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    const { channelId, videoId } = req.params;
    if (!isUuid(videoId)) throw badRequest("Invalid video id");
    const upcoming = await query(
      "SELECT 1 FROM schedule WHERE video_id = $1 AND end_time > NOW() LIMIT 1",
      [videoId]
    );
    if (upcoming.rows[0]) {
      throw badRequest("This video is on the schedule. Remove those airings first.");
    }
    const { rowCount } = await query(
      `UPDATE videos SET status = 'rejected', rejection_reason = 'removed from library', updated_at = NOW()
       WHERE id = $1 AND channel_id = $2 AND youtube_video_id IS NOT NULL AND status = 'ready'`,
      [videoId, channelId]
    );
    if (!rowCount) throw notFound("Video not found");
    await audit(req, "portal.youtube.remove", channelId, { videoId });
    ok(res, { success: true });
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
