import { randomBytes } from "node:crypto";
import { Router, type Router as ExpressRouter } from "express";
import { query, transaction } from "../config/database";
import { redisClient } from "../config/redis";
import { env } from "../config/env";
import { authenticate } from "../middleware/auth";
import {
  filterToChannelLibrary,
  getChannelAccess,
  isUuid,
  requireChannelAccess,
  type ChannelScopedRequest,
} from "../middleware/channelAccess";
import { asyncHandler } from "../utils/asyncHandler";
import { ok } from "../utils/response";
import { badRequest, forbidden, notFound } from "../middleware/errorHandler";
import { getIo, rooms } from "../sockets";
import type { AuthedRequest } from "../types";

const router: ExpressRouter = Router();
// Who may program a channel: network staff (any channel, any video) or a
// member of that channel's team (their channel, their team's uploads only).
const channelScheduler = requireChannelAccess();

// GET /api/channels/:channelId/schedule?date=YYYY-MM-DD
router.get(
  "/channels/:channelId/schedule",
  asyncHandler(async (req, res) => {
    const date = (req.query.date as string) ?? new Date().toISOString().slice(0, 10);
    // ?from=&to= (ISO instants, up to 8 days) lets the caller ask for its own
    // local day or week; ?date= keeps meaning one UTC day.
    const from = req.query.from ? new Date(req.query.from as string) : null;
    const to = req.query.to ? new Date(req.query.to as string) : null;
    const ranged = from && to && !isNaN(+from) && !isNaN(+to);
    if (ranged && (+to! <= +from! || +to! - +from! > 8 * 86_400_000)) {
      throw badRequest("from/to must span at most 8 days");
    }
    const { rows } = await query(
      `SELECT s.id, s.title, s.start_time, s.end_time, s.is_filler, s.is_ad_break, s.is_live,
              v.id AS video_id, v.title AS video_title, v.thumbnail_url, v.duration_seconds,
              v.youtube_video_id
       FROM schedule s
       LEFT JOIN videos v ON v.id = s.video_id
       WHERE s.channel_id = $1
         AND s.start_time >= $2::timestamptz
         AND s.start_time <  $3::timestamptz
       ORDER BY s.start_time ASC`,
      ranged
        ? [req.params.channelId, from!.toISOString(), to!.toISOString()]
        : [req.params.channelId, `${date}T00:00:00Z`, new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString()]
    );
    ok(res, { date, items: rows });
  })
);

// GET /api/channels/:channelId/live-input (network staff or channel team)
// Where this channel's live feed is sent: the ingest server and stream key.
router.get(
  "/channels/:channelId/live-input",
  authenticate,
  channelScheduler,
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    const { rows } = await query<{ stream_key: string | null }>(
      "SELECT stream_key FROM channels WHERE id = $1",
      [req.params.channelId]
    );
    if (!rows[0]) throw notFound("Channel not found");
    ok(res, { server: env.LIVE_INGEST_URL, streamKey: rows[0].stream_key });
  })
);

// POST /api/channels/:channelId/live-input/key (network staff or channel team)
// Create the channel's stream key, or replace it (the old key stops working).
router.post(
  "/channels/:channelId/live-input/key",
  authenticate,
  channelScheduler,
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    const streamKey = randomBytes(24).toString("hex");
    const { rowCount } = await query("UPDATE channels SET stream_key = $2 WHERE id = $1", [
      req.params.channelId,
      streamKey,
    ]);
    if (!rowCount) throw notFound("Channel not found");
    ok(res, { server: env.LIVE_INGEST_URL, streamKey });
  })
);

// POST /api/channels/:channelId/schedule (network staff or channel team)
router.post(
  "/channels/:channelId/schedule",
  authenticate,
  channelScheduler,
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    const channelId = req.params.channelId;
    const { videoId, startTime, endTime, title, isAdBreak, adPodId, isLive } = req.body as {
      videoId?: string;
      startTime: string;
      endTime: string;
      title?: string;
      isAdBreak?: boolean;
      adPodId?: string;
      isLive?: boolean;
    };
    if (!startTime || !endTime) {
      throw badRequest("startTime, endTime required");
    }
    if (isLive && (videoId || isAdBreak)) {
      throw badRequest("A live show has no video and is not an ad break");
    }
    if (isLive && !title?.trim()) throw badRequest("A live show needs a title");
    if (!isAdBreak && !isLive && !videoId) {
      throw badRequest("videoId required (or set isAdBreak for an ad break, isLive for a live show)");
    }
    if (new Date(endTime) <= new Date(startTime)) {
      throw badRequest("endTime must be after startTime");
    }
    const staff = req.channelAccess === "staff";
    // Ad pods are network inventory; a channel team can place a break but
    // not choose what fills it.
    if (adPodId && !staff) throw forbidden("Only network staff can assign an ad pod");
    if (videoId && !staff) {
      const mine = await filterToChannelLibrary(channelId, [videoId]);
      if (!mine.has(videoId)) {
        throw forbidden("That video isn't in this channel's library");
      }
    }

    // An ad break has no video (the playout engine fills it from ad campaigns).
    let programTitle = title ?? "Ad Break";
    if (videoId) {
      const v = await query<{ status: string; title: string }>(
        "SELECT status, title FROM videos WHERE id = $1",
        [videoId]
      );
      if (!v.rows[0]) throw notFound("Video not found");
      if (v.rows[0].status !== "ready") {
        throw badRequest("Video is not ready to schedule", "VIDEO_NOT_READY");
      }
      programTitle = title ?? v.rows[0].title;
    }

    try {
      const { rows } = await query(
        `INSERT INTO schedule
           (channel_id, video_id, title, start_time, end_time, is_ad_break, ad_pod_id, created_by, is_live)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id, start_time, end_time, is_ad_break, is_live`,
        [
          channelId, videoId ?? null, programTitle, startTime, endTime,
          isAdBreak ?? false, adPodId ?? null, req.user!.id, isLive ?? false,
        ]
      );
      try {
        getIo().to(rooms.channel(channelId)).emit("schedule-updated", { channelId });
      } catch {
        /* socket optional */
      }
      ok(res, { item: rows[0] }, 201);
    } catch (err) {
      // EXCLUDE constraint → overlapping program.
      if ((err as { code?: string }).code === "23P01") {
        throw badRequest("Overlaps an existing program on this channel", "SCHEDULE_OVERLAP");
      }
      throw err;
    }
  })
);

// POST /api/channels/:channelId/schedule/auto-fill (network staff or channel team)
// Fill a time window with a playlist: videos placed back-to-back, skipping
// around existing blocks. Optional loop, shuffle, and periodic ad breaks.
router.post(
  "/channels/:channelId/schedule/auto-fill",
  authenticate,
  channelScheduler,
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    const channelId = req.params.channelId;
    const {
      videoIds,
      startTime,
      endTime,
      loop = false,
      shuffle = false,
      adBreakEveryMinutes = 0,
      adBreakDurationSeconds = 60,
    } = req.body as {
      videoIds: string[];
      startTime: string;
      endTime: string;
      loop?: boolean;
      shuffle?: boolean;
      adBreakEveryMinutes?: number;
      adBreakDurationSeconds?: number;
    };

    if (!Array.isArray(videoIds) || videoIds.length === 0 || !videoIds.every(isUuid))
      throw badRequest("videoIds required");
    const start = new Date(startTime).getTime();
    const end = new Date(endTime).getTime();
    if (!start || !end || end <= start) throw badRequest("Invalid time window");
    if (end - start > 7 * 24 * 3600_000) throw badRequest("Window too large (max 7 days)");

    // Ready videos with durations, preserving request order.
    const vres = await query<{ id: string; title: string; duration_seconds: number | null }>(
      `SELECT id, title, duration_seconds FROM videos
       WHERE id = ANY($1::uuid[]) AND status = 'ready'`,
      [videoIds]
    );
    // A channel team may only program its own uploads.
    const allowed =
      req.channelAccess === "staff" ? null : await filterToChannelLibrary(channelId, videoIds);
    const byId = new Map(
      vres.rows.filter((v) => !allowed || allowed.has(v.id)).map((v) => [v.id, v])
    );
    let playlist = videoIds
      .map((id) => byId.get(id))
      .filter((v): v is NonNullable<typeof v> => Boolean(v && v.duration_seconds));
    if (playlist.length === 0)
      throw badRequest("No ready videos with known duration in the selection");
    if (shuffle) playlist = [...playlist].sort(() => Math.random() - 0.5);

    // Existing blocks in the window (collision map).
    const existing = await query<{ s: string; e: string }>(
      `SELECT start_time AS s, end_time AS e FROM schedule
       WHERE channel_id = $1 AND end_time > to_timestamp($2/1000.0)
         AND start_time < to_timestamp($3/1000.0)
       ORDER BY start_time`,
      [channelId, start, end]
    );
    const blocks = existing.rows.map((b) => ({
      s: new Date(b.s).getTime(),
      e: new Date(b.e).getTime(),
    }));

    // Advance the cursor past any block a placement of durMs would collide with.
    const place = (cursor: number, durMs: number): number => {
      let c = cursor;
      for (const b of blocks) {
        if (c < b.e && c + durMs > b.s) c = b.e;
      }
      return c;
    };

    interface Row { videoId: string | null; title: string; s: number; e: number; isAd: boolean }
    const rows: Row[] = [];
    let cursor = start;
    let sinceAdMs = 0;
    const adEveryMs = Math.max(0, adBreakEveryMinutes) * 60_000;
    const adDurMs = Math.min(600, Math.max(15, adBreakDurationSeconds)) * 1000;
    const MAX_ROWS = 500;

    outer: for (let pass = 0; pass < (loop ? 1000 : 1); pass++) {
      let placedThisPass = 0;
      for (const v of playlist) {
        if (rows.length >= MAX_ROWS) break outer;
        const durMs = (v.duration_seconds as number) * 1000;
        // periodic ad break before the next program
        if (adEveryMs > 0 && sinceAdMs >= adEveryMs) {
          const c = place(cursor, adDurMs);
          if (c + adDurMs <= end) {
            rows.push({ videoId: null, title: "Ad Break", s: c, e: c + adDurMs, isAd: true });
            blocks.push({ s: c, e: c + adDurMs });
            cursor = c + adDurMs;
            sinceAdMs = 0;
          }
        }
        const c = place(cursor, durMs);
        if (c + durMs > end) {
          if (loop) break outer; // window exhausted
          continue; // non-loop: a shorter later video may still fit
        }
        rows.push({ videoId: v.id, title: v.title, s: c, e: c + durMs, isAd: false });
        blocks.push({ s: c, e: c + durMs });
        cursor = c + durMs;
        sinceAdMs += durMs;
        placedThisPass++;
      }
      if (!loop || placedThisPass === 0) break;
    }

    if (rows.length === 0)
      throw badRequest("Nothing fits in that window (check existing programming)");

    try {
      await transaction(async (c) => {
        for (const r of rows) {
          await c.query(
            `INSERT INTO schedule
               (channel_id, video_id, title, start_time, end_time, is_ad_break, created_by)
             VALUES ($1,$2,$3,to_timestamp($4/1000.0),to_timestamp($5/1000.0),$6,$7)`,
            [channelId, r.videoId, r.title, r.s, r.e, r.isAd, req.user!.id]
          );
        }
      });
    } catch (err) {
      if ((err as { code?: string }).code === "23P01") {
        throw badRequest(
          "Overlap while writing (schedule changed concurrently) — retry",
          "SCHEDULE_OVERLAP"
        );
      }
      throw err;
    }

    try {
      getIo().to(rooms.channel(channelId)).emit("schedule-updated", { channelId });
    } catch {
      /* socket optional */
    }
    ok(
      res,
      {
        created: rows.length,
        programs: rows.filter((r) => !r.isAd).length,
        adBreaks: rows.filter((r) => r.isAd).length,
        firstStart: new Date(rows[0].s).toISOString(),
        lastEnd: new Date(rows[rows.length - 1].e).toISOString(),
      },
      201
    );
  })
);

// Insert a copy of schedule row `src` at a new start, unless something is
// already scheduled there. Returns true when the copy was placed.
const COPY_SQL = `
  INSERT INTO schedule (channel_id, video_id, title, start_time, end_time, is_ad_break, ad_pod_id, is_live, created_by)
  SELECT s.channel_id, s.video_id, s.title, $2::timestamptz, $2::timestamptz + (s.end_time - s.start_time),
         s.is_ad_break, s.ad_pod_id, s.is_live, $3
  FROM schedule s
  WHERE s.id = $1
    AND NOT EXISTS (
      SELECT 1 FROM schedule o
      WHERE o.channel_id = s.channel_id
        AND tstzrange(o.start_time, o.end_time) && tstzrange($2::timestamptz, $2::timestamptz + (s.end_time - s.start_time))
    )`;

function emitScheduleUpdated(channelId: string) {
  try {
    getIo().to(rooms.channel(channelId)).emit("schedule-updated", { channelId });
  } catch {
    /* socket optional */
  }
}

// POST /api/schedule/:itemId/repeat { starts: ISO[] }
// Repeat one slot (program, ad break or live show) at each given start time.
// The caller works out the dates in its own time zone, so "every weekday at
// 7pm" stays 7pm across clock changes. Occurrences that would overlap are
// skipped and counted.
router.post(
  "/schedule/:itemId/repeat",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    const itemId = req.params.itemId;
    const starts = (req.body?.starts as unknown[]) ?? [];
    if (!isUuid(itemId)) throw notFound("Schedule item not found");
    if (!Array.isArray(starts) || starts.length === 0 || starts.length > 200) {
      throw badRequest("starts must list 1 to 200 times");
    }
    const times = starts.map((t) => new Date(String(t)));
    if (times.some((t) => isNaN(+t) || +t < Date.now())) {
      throw badRequest("Every repeat must be a valid time in the future");
    }
    const item = await query<{ channel_id: string }>("SELECT channel_id FROM schedule WHERE id = $1", [itemId]);
    if (!item.rows[0]) throw notFound("Schedule item not found");
    const access = await getChannelAccess(req.user!, item.rows[0].channel_id);
    if (!access) throw forbidden("You don't manage this channel");

    let created = 0;
    await transaction(async (client) => {
      for (const t of times) {
        const r = await client.query(COPY_SQL, [itemId, t.toISOString(), req.user!.id]);
        created += r.rowCount ?? 0;
      }
    });
    emitScheduleUpdated(item.rows[0].channel_id);
    ok(res, { created, skipped: times.length - created }, 201);
  })
);

// POST /api/channels/:channelId/schedule/copy-day { from, targets: ISO[] }
// Copy the 24 hours starting at `from` (the caller's local midnight) onto each
// target day (also local midnights). Slots that would overlap are skipped.
router.post(
  "/channels/:channelId/schedule/copy-day",
  authenticate,
  channelScheduler,
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    const channelId = req.params.channelId;
    const from = new Date(String(req.body?.from ?? ""));
    const targets = ((req.body?.targets as unknown[]) ?? []).map((t) => new Date(String(t)));
    if (isNaN(+from)) throw badRequest("from is required");
    if (targets.length === 0 || targets.length > 31 || targets.some((t) => isNaN(+t))) {
      throw badRequest("targets must list 1 to 31 days");
    }
    const source = await query<{ id: string; start_time: Date }>(
      `SELECT id, start_time FROM schedule
       WHERE channel_id = $1 AND start_time >= $2 AND start_time < $2::timestamptz + interval '1 day'
       ORDER BY start_time`,
      [channelId, from.toISOString()]
    );
    if (source.rows.length === 0) throw badRequest("Nothing is scheduled on that day to copy", "NOTHING_TO_COPY");

    let created = 0;
    let skipped = 0;
    await transaction(async (client) => {
      for (const day of targets) {
        for (const row of source.rows) {
          const start = new Date(+day + (+new Date(row.start_time) - +from));
          if (+start < Date.now()) {
            skipped++;
            continue;
          }
          const r = await client.query(COPY_SQL, [row.id, start.toISOString(), req.user!.id]);
          if (r.rowCount) created++;
          else skipped++;
        }
      }
    });
    emitScheduleUpdated(channelId);
    ok(res, { created, skipped }, 201);
  })
);

// POST /api/channels/:channelId/break-now { seconds }
// Cut the live show that is on air right now to an ad break, then return to
// it. The playout engine picks the request up within a second.
router.post(
  "/channels/:channelId/break-now",
  authenticate,
  channelScheduler,
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    const channelId = req.params.channelId;
    const seconds = Number(req.body?.seconds);
    if (![30, 60, 90, 120, 180].includes(seconds)) throw badRequest("seconds must be 30, 60, 90, 120 or 180");
    const live = await query(
      `SELECT id FROM schedule
       WHERE channel_id = $1 AND is_live AND start_time <= NOW() AND end_time > NOW() + interval '10 seconds'`,
      [channelId]
    );
    if (!live.rows[0]) throw badRequest("A break can only be taken while a live show is on air", "NOT_LIVE");
    // Expires on its own if the engine never collects it.
    await redisClient.set(`playout:break:${channelId}`, String(seconds), "EX", 20);
    ok(res, { seconds });
  })
);

// DELETE /api/schedule/:itemId — future items only.
router.delete(
  "/schedule/:itemId",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    const itemId = req.params.itemId;
    if (!isUuid(itemId)) throw badRequest("Not found or already started", "CANNOT_DELETE");
    // The item decides which channel's access applies.
    const item = await query<{ channel_id: string }>(
      "SELECT channel_id FROM schedule WHERE id = $1",
      [itemId]
    );
    if (!item.rows[0]) throw badRequest("Not found or already started", "CANNOT_DELETE");
    const access = await getChannelAccess(req.user!, item.rows[0].channel_id);
    if (!access) throw forbidden("You don't manage this channel");

    const result = await query(
      "DELETE FROM schedule WHERE id = $1 AND start_time > NOW()",
      [itemId]
    );
    if (!result.rowCount) {
      throw badRequest("Not found or already started", "CANNOT_DELETE");
    }
    ok(res, { success: true });
  })
);

// GET /api/channels/:channelId/now-playing (public) — what is on right now.
router.get(
  "/channels/:channelId/now-playing",
  asyncHandler(async (req, res) => {
    const channelId = req.params.channelId;

    // The schedule is the source of truth for what is on. A YouTube slot never
    // reaches the playout stream (it airs a slate), so it is answered from the
    // schedule and the viewer's player switches to YouTube at the right offset.
    const { rows } = await query<{
      title: string;
      hls_url: string | null;
      thumbnail_url: string | null;
      youtube_video_id: string | null;
      start_time: Date;
      end_time: Date;
      is_live: boolean;
    }>(
      `SELECT s.title, v.hls_url, v.thumbnail_url, s.start_time, s.end_time, s.is_live,
              CASE WHEN v.status = 'ready' THEN v.youtube_video_id END AS youtube_video_id
       FROM schedule s LEFT JOIN videos v ON v.id = s.video_id
       WHERE s.channel_id = $1 AND s.start_time <= NOW() AND s.end_time > NOW()
       ORDER BY s.start_time ASC LIMIT 1`,
      [channelId]
    );
    const row = rows[0];

    if (!row?.youtube_video_id) {
      const cached = await redisClient.get(`nowplaying:${channelId}`);
      if (cached) {
        ok(res, { item: JSON.parse(cached) });
        return;
      }
    }
    if (!row) {
      ok(res, { item: null });
      return;
    }
    const now = Date.now();
    const item = {
      title: row.title,
      hlsUrl: row.hls_url,
      thumbnail: row.thumbnail_url,
      youtubeVideoId: row.youtube_video_id,
      isLive: row.is_live,
      elapsedSeconds: Math.max(0, Math.floor((now - new Date(row.start_time).getTime()) / 1000)),
      remainingSeconds: Math.max(0, Math.floor((new Date(row.end_time).getTime() - now) / 1000)),
    };
    ok(res, { item });
  })
);

export default router;
