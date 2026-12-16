import { Router, type Router as ExpressRouter } from "express";
import { z } from "zod";
import { query, transaction } from "../config/database";
import { authenticate } from "../middleware/auth";
import {
  filterToChannelLibrary,
  isNetworkStaff,
  isUuid,
  requireChannelAccess,
  type ChannelScopedRequest,
} from "../middleware/channelAccess";
import { badRequest, forbidden, notFound } from "../middleware/errorHandler";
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
import { loopSeconds, positionAt, type PlaylistEntry } from "../services/playlistClock";
import type { AuthedRequest } from "../types";
import { artUpload, imageFromRequest, storeArt } from "../services/artStorage";
import { redisClient } from "../config/redis";
import type { ChannelPlan } from "../config/pricing";
import { requireFeature } from "../services/planLimits";
import { AGREEMENT_VERSION, createChannelWithOwner, notifyAdminsSubmitted, setupState } from "../services/channelOnboarding";
import { readSignature, recordAcceptance } from "../services/agreements";
import { setupUrl } from "../services/onboardingReminders";
import { channelStartedEmail, sendEmail } from "../config/email";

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
  c.artwork_url, c.banner_url, c.viewer_count, c.requires_premium, c.hls_output_url, c.mode,
  c.review_status, c.suspended_at, c.suspension_reason, c.suspension_note, c.plan, c.payment_failed_at,
  c.is_network, c.is_main`;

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

// ── setup checklist ─────────────────────────────────────────────────────────
// GET /api/portal/channels/:channelId/setup
router.get(
  "/channels/:channelId/setup",
  anyMember,
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    ok(res, await setupState(req.params.channelId));
  })
);

// POST /api/portal/channels/start { name, genre?, description? }
// Self-serve: anyone with a verified account starts a channel and becomes its
// owner. It stays hidden until they finish setup and the network approves it.
const MAX_UNAPPROVED_CHANNELS = 2;
router.post(
  "/channels/start",
  validateBody(
    z.object({
      name: z.string().trim().min(2).max(80),
      genre: z.string().trim().max(100).optional(),
      description: z.string().trim().max(2000).optional(),
    }).strict()
  ),
  asyncHandler(async (req: AuthedRequest, res) => {
    const me = await query<{ email: string; email_verified: boolean; is_active: boolean }>(
      "SELECT email, email_verified, is_active FROM users WHERE id = $1",
      [req.user!.id]
    );
    const u = me.rows[0];
    if (!u?.is_active) throw forbidden("This account can't start a channel");
    if (!u.email_verified) throw badRequest("Confirm your email address first, then start your channel", "EMAIL_NOT_VERIFIED");
    const open = await query<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM channels c JOIN channel_members m ON m.channel_id = c.id
        WHERE m.user_id = $1 AND m.role = 'owner' AND c.review_status <> 'approved'`,
      [req.user!.id]
    );
    if (open.rows[0].n >= MAX_UNAPPROVED_CHANNELS) {
      throw badRequest("Finish setting up the channel you've already started first", "TOO_MANY_CHANNELS");
    }
    const b = req.body as { name: string; genre?: string; description?: string };
    const created = await createChannelWithOwner({
      name: b.name,
      genre: b.genre || null,
      description: b.description || null,
      ownerEmail: u.email,
      actorId: req.user!.id,
      reviewStatus: "draft",
      createdVia: "self_serve",
    });
    await audit(req, "portal.channel.start", created.id, { name: b.name });
    const m = channelStartedEmail(b.name, setupUrl(created.id));
    await sendEmail(u.email, m.subject, m.html, m.text).catch(() => undefined);
    ok(res, { id: created.id, slug: created.slug }, 201);
  })
);

// POST /api/portal/channels/:channelId/setup/keep-free — stay on Partner.
router.post(
  "/channels/:channelId/setup/keep-free",
  ownerOnly,
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    await query("UPDATE channels SET plan_confirmed_at = NOW() WHERE id = $1", [req.params.channelId]);
    ok(res, await setupState(req.params.channelId));
  })
);

// POST /api/portal/channels/:channelId/setup/agreement  { version, signerName, organization? }
router.post(
  "/channels/:channelId/setup/agreement",
  ownerOnly,
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    const sig = readSignature(req.body);
    await recordAcceptance(req, req.user!.id, sig, { channelId: req.params.channelId });
    await query(
      `UPDATE channels SET agreement_version = $2, agreement_accepted_at = NOW(), agreement_accepted_by = $3
        WHERE id = $1`,
      [req.params.channelId, AGREEMENT_VERSION, req.user!.id]
    );
    await audit(req, "channel.agreement", req.params.channelId, { version: AGREEMENT_VERSION, signer: sig.signerName });
    ok(res, await setupState(req.params.channelId));
  })
);

// POST /api/portal/channels/:channelId/setup/submit — ask the network to review.
router.post(
  "/channels/:channelId/setup/submit",
  ownerOnly,
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    const state = await setupState(req.params.channelId);
    if (state.reviewStatus !== "draft") throw badRequest("This channel isn't waiting to be submitted", "NOT_DRAFT");
    if (!state.readyToSubmit) throw badRequest("Finish the required steps first", "NOT_READY");
    const { rows } = await query<{ name: string }>(
      `UPDATE channels SET review_status = 'submitted', submitted_at = NOW()
        WHERE id = $1 AND review_status = 'draft' RETURNING name`,
      [req.params.channelId]
    );
    if (rows[0]) await notifyAdminsSubmitted(req.params.channelId, rows[0].name);
    await audit(req, "channel.submit", req.params.channelId);
    ok(res, await setupState(req.params.channelId));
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
router.post(
  "/channels/:channelId/art/:kind",
  anyMember,
  artUpload.single("image"),
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    const kind = req.params.kind;
    if (kind !== "poster" && kind !== "banner") throw badRequest("kind must be poster or banner");
    const { bytes, type } = await imageFromRequest(req);
    const url = await storeArt(`channel-art/${req.params.channelId}/${kind}`, bytes, type);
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

// POST /api/portal/channels/:channelId/mode { mode } — owner picks the kind of
// channel: a playlist channel, on-demand only, or a live channel (Channel Pro
// and up) with a schedule and Go Live.
router.post(
  "/channels/:channelId/mode",
  ownerOnly,
  validateBody(z.object({ mode: z.enum(["live", "playlist", "on_demand"]) }).strict()),
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    const id = req.params.channelId;
    const next = req.body.mode as "live" | "playlist" | "on_demand";
    const { rows } = await query<{
      slug: string; mode: string; is_main: boolean; plan: ChannelPlan; is_network: boolean;
      review_status: string; suspended_at: Date | null;
    }>(
      "SELECT slug, mode, is_main, plan, is_network, review_status, suspended_at FROM channels WHERE id = $1",
      [id]
    );
    const c = rows[0];
    if (!c) throw notFound("Channel not found");
    if (c.is_main) throw badRequest("The main channel is always live", "MAIN_MUST_BE_LIVE");
    if (next === c.mode) {
      ok(res, { mode: c.mode });
      return;
    }
    if (next === "live") await requireFeature(id, "live");
    await query(
      `UPDATE channels SET mode = $2, updated_at = NOW(),
              playlist_started_at = CASE WHEN $3 THEN NOW() ELSE playlist_started_at END
        WHERE id = $1`,
      [id, next, next === "playlist"]
    );
    // Only a live channel has a 24-hour stream; a channel still in review or
    // suspended starts it when it is approved or restored.
    const onAir = c.review_status === "approved" && !c.suspended_at;
    if (c.mode === "live" || (next === "live" && onAir)) {
      await redisClient
        .publish("apex:playout:control", JSON.stringify({ action: next === "live" ? "start" : "stop", channelId: id, slug: c.slug }))
        .catch(() => undefined);
    }
    await audit(req, "portal.channel.mode", id, { from: c.mode, to: next });
    ok(res, { mode: next });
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
    const STATUSES = ["uploading", "processing", "ready", "scheduled", "failed", "rejected"];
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
        `SELECT v.id, v.title, v.status, v.rejection_reason, v.duration_seconds, v.release_at,
                v.thumbnail_url, v.type, v.created_at,
                v.youtube_video_id, v.youtube_channel_title, v.is_vertical,
                v.replaced_youtube_id, v.replacing_since, v.replace_error,
                (v.s3_mezzanine_key IS NOT NULL) AS has_file,
                u.display_name AS uploaded_by,
                v.show_id, sh.title AS show_title, se.number AS season_number, v.episode_number
         ${where.replace(
           "WHERE",
           `JOIN users u ON u.id = v.creator_id
            LEFT JOIN shows sh ON sh.id = v.show_id
            LEFT JOIN show_seasons se ON se.id = v.season_id WHERE`
         )}
         ORDER BY v.created_at DESC LIMIT $3 OFFSET $4`,
        [req.params.channelId, status, limit, offset]
      ),
      query<{ n: string }>(`SELECT COUNT(*) AS n ${where}`, [req.params.channelId, status]),
    ]);
    ok(res, paginate(items.rows, Number(total.rows[0].n), { page, limit, offset }));
  })
);

// ─────────────────────── playlist channel ───────────────────────
// A playlist channel loops its list on a shared clock (services/playlistClock).

// GET /api/portal/channels/:channelId/playlist — the list, in order, and where
// the clock is right now.
router.get(
  "/channels/:channelId/playlist",
  anyMember,
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    const channelId = req.params.channelId;
    const [ch, items] = await Promise.all([
      query<{ mode: string; playlist_started_at: Date | null; playlist_break_seconds: number; auto_min_seconds: number | null; auto_max_seconds: number | null }>(
        "SELECT mode, playlist_started_at, playlist_break_seconds, auto_min_seconds, auto_max_seconds FROM channels WHERE id = $1",
        [channelId]
      ),
      query<{
        id: string; video_id: string; title: string | null; status: string; duration_seconds: number | null;
        thumbnail_url: string | null; hls_url: string | null; youtube_video_id: string | null;
      }>(
        `SELECT p.id, v.id AS video_id, v.title, v.status, v.duration_seconds, v.thumbnail_url,
                v.hls_url, v.youtube_video_id
           FROM channel_playlist_items p JOIN videos v ON v.id = p.video_id
          WHERE p.channel_id = $1 ORDER BY p.position, p.created_at`,
        [channelId]
      ),
    ]);
    const c = ch.rows[0];
    const entries: PlaylistEntry[] = items.rows
      .filter((r) => r.status === "ready")
      .map((r) => ({
        videoId: r.video_id, title: r.title ?? "Untitled", durationSeconds: r.duration_seconds ?? 0,
        hlsUrl: r.hls_url, youtubeVideoId: r.youtube_video_id, thumbnail: r.thumbnail_url,
      }));
    const startedAtMs = c.playlist_started_at ? new Date(c.playlist_started_at).getTime() : Date.now();
    const pos = c.mode === "playlist" ? positionAt(entries, c.playlist_break_seconds, startedAtMs, Date.now()) : null;
    ok(res, {
      mode: c.mode,
      // Automatic channel (Transit TV): fills itself with every video of this length.
      auto: c.auto_min_seconds != null ? { minSeconds: c.auto_min_seconds, maxSeconds: c.auto_max_seconds } : null,
      breakSeconds: c.playlist_break_seconds,
      loopSeconds: loopSeconds(entries, c.playlist_break_seconds),
      now: pos && {
        videoId: pos.entry.videoId, title: pos.entry.title, adBreak: pos.kind === "break",
        nextTitle: pos.next.title, remainingSeconds: pos.remainingSeconds,
      },
      items: items.rows.map((r) => ({
        id: r.id,
        videoId: r.video_id,
        title: r.title,
        status: r.status,
        durationSeconds: r.duration_seconds,
        thumbnailUrl: r.thumbnail_url,
        youtube: Boolean(r.youtube_video_id),
        // Why a video is being skipped, if it is.
        skipped:
          r.status !== "ready" ? "Not ready to play yet"
          : !r.duration_seconds ? "Its length isn\u2019t known yet"
          : !r.hls_url && !r.youtube_video_id ? "It has no playable file"
          : null,
      })),
    });
  })
);

const playlistSchema = z
  .object({
    videoIds: z.array(z.string().uuid()).max(500),
    breakSeconds: z.number().int().min(0).max(300).optional(),
  })
  .strict();

// PUT /api/portal/channels/:channelId/playlist — replace the list and its order.
// The same video may appear more than once.
router.put(
  "/channels/:channelId/playlist",
  anyMember,
  validateBody(playlistSchema),
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    const channelId = req.params.channelId;
    const { videoIds, breakSeconds } = req.body as z.infer<typeof playlistSchema>;
    const unique = [...new Set(videoIds)];
    if (unique.length > 0) {
      const found = await query<{ id: string }>("SELECT id FROM videos WHERE id = ANY($1::uuid[])", [unique]);
      const exists = new Set(found.rows.map((r) => r.id));
      // A channel team may only program its own library; staff can use any title.
      const allowed = req.channelAccess === "staff" ? exists : await filterToChannelLibrary(channelId, unique);
      const bad = unique.find((id) => !exists.has(id) || !allowed.has(id));
      if (bad) throw badRequest("One of those videos isn\u2019t in this channel\u2019s library", "NOT_IN_LIBRARY");
    }
    await transaction(async (c) => {
      await c.query("DELETE FROM channel_playlist_items WHERE channel_id = $1", [channelId]);
      if (videoIds.length > 0) {
        await c.query(
          `INSERT INTO channel_playlist_items (channel_id, video_id, position)
           SELECT $1, v, ord FROM unnest($2::uuid[]) WITH ORDINALITY AS t(v, ord)`,
          [channelId, videoIds]
        );
      }
      if (breakSeconds !== undefined) {
        await c.query("UPDATE channels SET playlist_break_seconds = $2, updated_at = NOW() WHERE id = $1", [channelId, breakSeconds]);
      }
    });
    await audit(req, "playlist.update", channelId, { count: videoIds.length, breakSeconds });
    ok(res, { success: true, count: videoIds.length });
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
      `SELECT COALESCE(youtube_video_id, replaced_youtube_id) AS youtube_video_id FROM videos
       WHERE channel_id = $1 AND status = 'ready'
         AND (youtube_video_id = ANY($2::text[]) OR replaced_youtube_id = ANY($2::text[]))`,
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
      // Already here as an uploaded file (it replaced this YouTube video).
      const asFile = await query(
        "SELECT 1 FROM videos WHERE channel_id = $1 AND replaced_youtube_id = $2 LIMIT 1",
        [channelId, v.youtubeVideoId]
      );
      if (asFile.rowCount) {
        skipped.push({ youtubeVideoId: v.youtubeVideoId, title: v.title, reason: "Already in your library as a file" });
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
