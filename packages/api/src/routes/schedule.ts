import { randomBytes } from "node:crypto";
import { midrollPoints } from "../services/adPods";
import jwt from "jsonwebtoken";
import { Router, type Router as ExpressRouter } from "express";
import { query, transaction } from "../config/database";
import { redisClient } from "../config/redis";
import { env } from "../config/env";
import { liveFeedInfo, type LiveFeedInfo } from "../services/liveFeed";
import { loadPlaylists } from "../services/playlists";
import { positionAt } from "../services/playlistClock";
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
import { requireFeature } from "../services/planLimits";
import { publicChannel } from "../services/channelStatus";
import { pushOnce } from "../services/push";
import { attachLiveShop, isHaggleChannel, markLive, endSession, sessionHeldBy, showInWindow, type StageSession } from "../services/haggleTv";
import { notifyFollowersLive } from "../services/sellerFollows";
import { CARD_SECONDS, momentsFor } from "../services/productCards";

const router: ExpressRouter = Router();

const isMainChannel = async (channelId: string): Promise<boolean> =>
  Boolean((await query("SELECT 1 FROM channels WHERE id = $1 AND is_main", [channelId])).rowCount);
// Who may program a channel: network staff (any channel, any video) or a
// member of that channel's team (their channel, their team's uploads only).
const channelScheduler = requireChannelAccess();
// Programming a live channel and going live come with Channel Pro (network
// staff can always prepare a channel's schedule).
const liveFeature = asyncHandler(async (req: HaggleScopedRequest, _res, next) => {
  if (req.channelAccess !== "staff" && !req.haggleSession) await requireFeature(req.params.channelId, "live");
  next();
});
// Haggle TV: the seller whose turn it is on the shared channel gets the Go
// Live tools for it (key, preview, webcam, go live, end) and nothing else.
type HaggleScopedRequest = ChannelScopedRequest & { haggleSession?: StageSession };
const liveInputAccess = asyncHandler(async (req: HaggleScopedRequest, res, next) => {
  if (req.user && (await isHaggleChannel(req.params.channelId))) {
    const s = await sessionHeldBy(req.user.id);
    if (s) {
      req.haggleSession = s;
      next();
      return;
    }
  }
  await channelScheduler(req, res, next);
});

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
      `SELECT s.id, s.title, s.start_time, s.end_time, s.is_filler, s.is_ad_break, s.is_live, s.video_offset_seconds,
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
  liveInputAccess,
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
  liveFeature,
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

// ── Go Live studio ──────────────────────────────────────────────────────────

async function streamKeyOf(channelId: string): Promise<string | null> {
  const { rows } = await query<{ stream_key: string | null }>("SELECT stream_key FROM channels WHERE id = $1", [channelId]);
  if (!rows[0]) throw notFound("Channel not found");
  return rows[0].stream_key;
}

// GET /api/channels/:channelId/live-input/status
// Is an encoder (or the webcam) connected, and is the channel live right now?
router.get(
  "/channels/:channelId/live-input/status",
  authenticate,
  liveInputAccess,
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    const channelId = req.params.channelId;
    const key = await streamKeyOf(channelId);
    let feed: LiveFeedInfo = { connected: false };
    let reachable = true;
    if (key) {
      try {
        const r = await fetch(`${env.STREAMING_INTERNAL_URL}/stat`, { signal: AbortSignal.timeout(3000) });
        if (!r.ok) throw new Error(String(r.status));
        feed = liveFeedInfo(await r.text(), key);
      } catch {
        reachable = false;
      }
    }
    const live = await query<{ id: string; title: string; start_time: Date; end_time: Date }>(
      `SELECT id, title, start_time, end_time FROM schedule
       WHERE channel_id = $1 AND is_live AND end_time > NOW() ORDER BY start_time LIMIT 1`,
      [channelId]
    );
    const slot = live.rows[0] ?? null;
    ok(res, {
      hasKey: Boolean(key),
      streamingServerReachable: reachable,
      feed,
      onAir: Boolean(slot && +new Date(slot.start_time) <= Date.now()),
      liveSlot: slot,
    });
  })
);

// GET /api/channels/:channelId/live-input/preview/:file
// The raw feed, for the studio's preview player. The streaming server names
// these files by stream key, so the platform fetches them and hands them over
// under neutral names; the key never reaches the browser's address bar.
router.get(
  "/channels/:channelId/live-input/preview/:file",
  authenticate,
  liveInputAccess,
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    const key = await streamKeyOf(req.params.channelId);
    const file = req.params.file;
    if (!key) throw notFound("No stream key");
    const seg = /^seg-(\d+)\.ts$/.exec(file);
    if (file !== "index.m3u8" && !seg) throw notFound("Not found");
    const upstream = await fetch(
      `${env.STREAMING_INTERNAL_URL}/preview/${key}${seg ? `-${seg[1]}.ts` : ".m3u8"}`,
      { signal: AbortSignal.timeout(8000) }
    ).catch(() => null);
    if (!upstream?.ok) throw notFound("No feed yet");
    res.set("Cache-Control", "no-store");
    if (seg) {
      res.type("video/mp2t").send(Buffer.from(await upstream.arrayBuffer()));
      return;
    }
    const text = (await upstream.text()).replace(new RegExp(`^${key}-(\\d+)\\.ts$`, "gm"), "seg-$1.ts");
    res.type("application/vnd.apple.mpegurl").send(text);
  })
);

// POST /api/channels/:channelId/live-input/webcam-token
// A five-minute pass that lets this browser send its camera to the channel.
router.post(
  "/channels/:channelId/live-input/webcam-token",
  authenticate,
  liveInputAccess,
  liveFeature,
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    if (!(await streamKeyOf(req.params.channelId))) throw badRequest("Create a stream key first", "NO_STREAM_KEY");
    const token = jwt.sign({ type: "webcam", channelId: req.params.channelId, sub: req.user!.id }, env.JWT_ACCESS_SECRET, { expiresIn: "5m" });
    ok(res, { token, path: "/webcam-ingest/" });
  })
);

// POST /api/channels/:channelId/go-live { title, minutes, replace? }
// Put the channel live right now. Whatever is airing is cut short and anything
// scheduled inside the window is removed, so the caller must pass replace:true
// once the person has seen what will be replaced.
router.post(
  "/channels/:channelId/go-live",
  authenticate,
  liveInputAccess,
  liveFeature,
  asyncHandler(async (req: HaggleScopedRequest, res) => {
    const channelId = req.params.channelId;
    const stage = req.haggleSession;
    const title = String(req.body?.title ?? stage?.title ?? "").trim().slice(0, 200) || stage?.title || "";
    const minutes = Number(req.body?.minutes ?? stage?.minutes);
    if (!title) throw badRequest("Give the show a title");
    if (!(minutes >= 5 && minutes <= (stage ? 180 : 480))) throw badRequest(stage ? "Length must be 5 minutes to 3 hours" : "Length must be 5 minutes to 8 hours");
    if (!(await streamKeyOf(channelId))) throw badRequest("Create a stream key first", "NO_STREAM_KEY");
    if (stage) {
      // Haggle TV: the stage is this seller's, so filler and promos just make
      // way; another seller's booked show still can't be run over.
      const clash = await showInWindow(stage.seller_id, new Date(), new Date(Date.now() + minutes * 60_000));
      if (clash) {
        throw badRequest(
          `${clash.seller_name ?? "Another seller"} has a show booked at ${new Date(clash.starts_at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" })}. Pick a shorter length.`,
          "SHOW_BOOKED"
        );
      }
      req.body = { ...(req.body ?? {}), replace: true };
    }

    const result = await transaction(async (client) => {
      const now = new Date();
      const end = new Date(+now + minutes * 60_000);
      const clash = await client.query<{ id: string; title: string; start_time: Date; is_live: boolean; is_ad_break: boolean }>(
        `SELECT id, title, start_time, is_live, is_ad_break FROM schedule
         WHERE channel_id = $1 AND end_time > $2 AND start_time < $3 ORDER BY start_time`,
        [channelId, now, end]
      );
      const airing = clash.rows.filter((r) => +new Date(r.start_time) <= +now);
      const upcoming = clash.rows.filter((r) => +new Date(r.start_time) > +now);
      if (airing.some((r) => r.is_live)) throw badRequest("This channel is already live", "ALREADY_LIVE");
      if (clash.rows.length && req.body?.replace !== true) {
        return { needsConfirm: true as const, replaces: clash.rows.map((r) => ({ title: r.is_ad_break ? "Ad break" : r.title, start: r.start_time, airingNow: +new Date(r.start_time) <= +now })) };
      }
      if (airing.length) await client.query("UPDATE schedule SET end_time = $2 WHERE id = ANY($1)", [airing.map((r) => r.id), now]);
      if (upcoming.length) await client.query("DELETE FROM schedule WHERE id = ANY($1)", [upcoming.map((r) => r.id)]);
      const ins = await client.query(
        `INSERT INTO schedule (channel_id, title, start_time, end_time, is_live, created_by)
         VALUES ($1,$2,$3,$4,true,$5) RETURNING id, title, start_time, end_time`,
        [channelId, title, now, end, req.user!.id]
      );
      return { needsConfirm: false as const, item: ins.rows[0], replaced: clash.rows.length };
    });
    if (!result.needsConfirm) {
      await redisClient.set(`playout:cut:${channelId}`, "1", "EX", 15);
      emitScheduleUpdated(channelId);
      if (stage) {
        await markLive(stage.id, new Date(result.item.end_time));
        // The seller's live shop on Haggle TV: auctions, pins and chat moderation.
        let shopId = stage.live_shop_id;
        if (!shopId) {
          const open = await query<{ id: string }>(
            `SELECT id FROM live_shops WHERE channel_id = $1 AND host_id = $2 AND status IN ('live','scheduled')
              AND (status = 'live' OR starts_at BETWEEN NOW() - interval '2 hours' AND NOW() + interval '1 hour')
              ORDER BY (status = 'live') DESC, starts_at DESC LIMIT 1`,
            [channelId, stage.seller_id]
          );
          shopId = open.rows[0]?.id ?? null;
          if (!shopId) {
            const ins = await query<{ id: string }>(
              "INSERT INTO live_shops (channel_id, host_id, title, starts_at) VALUES ($1,$2,$3,NOW()) RETURNING id",
              [channelId, stage.seller_id, title]
            );
            shopId = ins.rows[0].id;
          }
          await attachLiveShop(stage.id, shopId);
        }
        await query("UPDATE live_shops SET status='live', starts_at=COALESCE(starts_at, NOW()) WHERE id=$1 AND status <> 'live'", [shopId]);
        await redisClient.set(`liveshop:active:${channelId}`, shopId, "EX", 7200);
        try {
          getIo().to(rooms.channel(channelId)).emit("live-shop-started", { liveShopId: shopId });
        } catch {
          /* socket optional */
        }
        void notifyFollowersLive(shopId).catch(() => undefined);
        (result as { liveShopId?: string }).liveShopId = shopId;
      } else {
        void notifyLive(channelId, title);
      }
    }
    ok(res, result, result.needsConfirm ? 200 : 201);
  })
);

// POST /api/channels/:channelId/end-live
// End the live show that is on air now; the channel returns to its schedule.
router.post(
  "/channels/:channelId/end-live",
  authenticate,
  liveInputAccess,
  asyncHandler(async (req: HaggleScopedRequest, res) => {
    const channelId = req.params.channelId;
    if (req.haggleSession) {
      // Haggle TV: ending the show gives the stage back.
      await endSession(req.haggleSession.id, "seller");
      ok(res, { ended: true });
      return;
    }
    const r = await query(
      "UPDATE schedule SET end_time = NOW() WHERE channel_id = $1 AND is_live AND start_time <= NOW() AND end_time > NOW()",
      [channelId]
    );
    if (!r.rowCount) throw badRequest("No live show is on air", "NOT_LIVE");
    await redisClient.set(`playout:cut:${channelId}`, "1", "EX", 15);
    emitScheduleUpdated(channelId);
    ok(res, { ended: true });
  })
);

// POST /api/channels/:channelId/schedule (network staff or channel team)
router.post(
  "/channels/:channelId/schedule",
  authenticate,
  channelScheduler,
  liveFeature,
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
      const v = await query<{ status: string; title: string; is_vertical: boolean | null; youtube_only: boolean }>(
        `SELECT status, title, is_vertical,
                (youtube_video_id IS NOT NULL AND s3_mezzanine_key IS NULL) AS youtube_only
         FROM videos WHERE id = $1`,
        [videoId]
      );
      if (!v.rows[0]) throw notFound("Video not found");
      if (v.rows[0].status !== "ready") {
        throw badRequest("Video is not ready to schedule", "VIDEO_NOT_READY");
      }
      // The main channel is watched on TVs: full-screen videos only.
      if (v.rows[0].is_vertical && (await isMainChannel(channelId))) {
        throw badRequest("Phone-sized videos can\u2019t go on the main channel", "VERTICAL_ON_MAIN");
      }
      // The main channel airs uploaded files only; YouTube is for on demand.
      if (v.rows[0].youtube_only && (await isMainChannel(channelId))) {
        throw badRequest(
          "This video only plays from YouTube. Add its original file (Library \u2192 Add original files) to air it on the main channel.",
          "YOUTUBE_ON_MAIN"
        );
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
  liveFeature,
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
      replace = false,
    } = req.body as {
      videoIds: string[];
      startTime: string;
      endTime: string;
      loop?: boolean;
      shuffle?: boolean;
      adBreakEveryMinutes?: number;
      adBreakDurationSeconds?: number;
      /** Take out programming in the window that hasn't started yet, then fill it. */
      replace?: boolean;
      /** Break long shows for ads about this often (minutes). Defaults to 12
       *  when ad breaks are on; 0 turns mid-show breaks off. */
      midrollEveryMinutes?: number;
    };
    const midrollEvery =
      ((req.body as { midrollEveryMinutes?: number }).midrollEveryMinutes ?? (adBreakEveryMinutes > 0 ? 12 : 0)) * 60;

    if (!Array.isArray(videoIds) || videoIds.length === 0 || !videoIds.every(isUuid))
      throw badRequest("videoIds required");
    const start = new Date(startTime).getTime();
    const end = new Date(endTime).getTime();
    if (!start || !end || end <= start) throw badRequest("Invalid time window");
    if (end - start > 7 * 24 * 3600_000) throw badRequest("Window too large (max 7 days)");

    // Ready videos with durations, preserving request order.
    // On the main channel, phone-sized videos and YouTube-only titles are
    // left out: it airs uploaded files only.
    const vres = await query<{ id: string; title: string; duration_seconds: number | null; ad_cue_points: number[] | null }>(
      `SELECT id, title, duration_seconds, ad_cue_points FROM videos
       WHERE id = ANY($1::uuid[]) AND status = 'ready'
         AND ($2::boolean IS NOT TRUE
              OR (is_vertical IS NOT TRUE AND (youtube_video_id IS NULL OR s3_mezzanine_key IS NOT NULL)))`,
      [videoIds, await isMainChannel(channelId)]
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
      throw badRequest(
        (await isMainChannel(channelId))
          ? "None of these can air on the main channel. It plays uploaded files only \u2014 add the original files to YouTube titles first."
          : "No ready videos with known duration in the selection"
      );
    if (shuffle) playlist = [...playlist].sort(() => Math.random() - 0.5);

    // Existing blocks in the window (collision map). When replacing, only
    // what has already started (or is a live show) stays in the way.
    const existing = await query<{ s: string; e: string }>(
      `SELECT start_time AS s, end_time AS e FROM schedule
       WHERE channel_id = $1 AND end_time > to_timestamp($2/1000.0)
         AND start_time < to_timestamp($3/1000.0)
         AND ($4::boolean IS NOT TRUE OR start_time <= NOW() OR is_live IS TRUE)
       ORDER BY start_time`,
      [channelId, start, end, replace]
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

    interface Row { videoId: string | null; title: string; s: number; e: number; isAd: boolean; offset?: number }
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
        // A long show is split into parts with an ad break between each.
        const cuts = midrollEvery > 0 ? midrollPoints(v.duration_seconds as number, v.ad_cue_points, midrollEvery) : [];
        const durMs = (v.duration_seconds as number) * 1000 + cuts.length * adDurMs;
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
        let at = c;
        let prev = 0;
        for (const cut of [...cuts, v.duration_seconds as number]) {
          const partMs = (cut - prev) * 1000;
          rows.push({ videoId: v.id, title: v.title, s: at, e: at + partMs, isAd: false, offset: prev });
          at += partMs;
          if (cut !== v.duration_seconds) {
            rows.push({ videoId: null, title: "Ad Break", s: at, e: at + adDurMs, isAd: true });
            at += adDurMs;
          }
          prev = cut;
        }
        blocks.push({ s: c, e: c + durMs });
        cursor = c + durMs;
        sinceAdMs = cuts.length ? ((v.duration_seconds as number) - cuts[cuts.length - 1]) * 1000 : sinceAdMs + durMs;
        placedThisPass++;
      }
      if (!loop || placedThisPass === 0) break;
    }

    if (rows.length === 0)
      throw badRequest("Nothing fits in that window (check existing programming)");

    try {
      await transaction(async (c) => {
        if (replace) {
          await c.query(
            `DELETE FROM schedule
              WHERE channel_id = $1 AND start_time > NOW()
                AND start_time >= to_timestamp($2/1000.0) AND start_time < to_timestamp($3/1000.0)
                AND is_live IS NOT TRUE`,
            [channelId, start, end]
          );
        }
        for (const r of rows) {
          await c.query(
            `INSERT INTO schedule
               (channel_id, video_id, title, start_time, end_time, is_ad_break, created_by, video_offset_seconds)
             VALUES ($1,$2,$3,to_timestamp($4/1000.0),to_timestamp($5/1000.0),$6,$7,$8)`,
            [channelId, r.videoId, r.title, r.s, r.e, r.isAd, req.user!.id, Math.round(r.offset ?? 0)]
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
        programs: rows.filter((r) => !r.isAd && !r.offset).length,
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
  INSERT INTO schedule (channel_id, video_id, title, start_time, end_time, is_ad_break, ad_pod_id, is_live, created_by, video_offset_seconds)
  SELECT s.channel_id, s.video_id, s.title, $2::timestamptz, $2::timestamptz + (s.end_time - s.start_time),
         s.is_ad_break, s.ad_pod_id, s.is_live, $3, s.video_offset_seconds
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
    if (access !== "staff") await requireFeature(item.rows[0].channel_id, "live");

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
  liveFeature,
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
  liveFeature,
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

// PATCH /api/schedule/:itemId — move a future item to a new start time,
// keeping its length. Used by the timeline when a block is dragged.
router.patch(
  "/schedule/:itemId",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    const itemId = req.params.itemId;
    const start = new Date(String((req.body as { startTime?: string }).startTime ?? ""));
    if (!isUuid(itemId) || Number.isNaN(start.getTime())) throw badRequest("Pick a valid time", "BAD_TIME");
    if (start.getTime() <= Date.now()) throw badRequest("Pick a time in the future", "IN_PAST");
    const item = await query<{ channel_id: string }>(
      "SELECT channel_id FROM schedule WHERE id = $1",
      [itemId]
    );
    if (!item.rows[0]) throw badRequest("Not found or already started", "CANNOT_MOVE");
    const access = await getChannelAccess(req.user!, item.rows[0].channel_id);
    if (!access) throw forbidden("You don't manage this channel");
    try {
      const moved = await query(
        `UPDATE schedule
            SET end_time = $2::timestamptz + (end_time - start_time), start_time = $2
          WHERE id = $1 AND start_time > NOW()
          RETURNING id, start_time, end_time`,
        [itemId, start.toISOString()]
      );
      if (!moved.rows[0]) throw badRequest("Not found or already started", "CANNOT_MOVE");
      ok(res, { item: moved.rows[0] });
    } catch (err) {
      // EXCLUDE constraint → it would land on top of another item.
      if ((err as { code?: string }).code === "23P01") {
        throw badRequest("That time overlaps something already scheduled", "OVERLAP");
      }
      throw err;
    }
  })
);

// GET /api/channels/:channelId/now-playing (public) — what is on right now.
router.get(
  "/channels/:channelId/now-playing",
  asyncHandler(async (req, res) => {
    const channelId = req.params.channelId;

    // A playlist channel has no schedule and no stream: its clock decides
    // what is on, and the viewer's player loads the video directly.
    if (isUuid(channelId)) {
      const pl = (await loadPlaylists([channelId])).get(channelId);
      if (pl) {
        const pos = positionAt(pl.entries, pl.breakSeconds, pl.startedAtMs, Date.now());
        ok(res, {
          item: pos && {
            playlist: true,
            // Changes whenever the player must load something new.
            key: `${pos.kind}:${pos.entry.videoId}:${pos.startMs}`,
            adBreak: pos.kind === "break",
            title: pos.kind === "break" ? `Up next: ${pos.next.title}` : pos.entry.title,
            nextTitle: pos.next.title,
            hlsUrl: pos.kind === "video" ? pos.entry.hlsUrl : null,
            videoId: pos.kind === "video" ? pos.entry.videoId : null,
            youtubeVideoId: pos.kind === "video" ? pos.entry.youtubeVideoId : null,
            thumbnail: (pos.kind === "break" ? pos.next : pos.entry).thumbnail,
            isLive: false,
            elapsedSeconds: pos.elapsedSeconds,
            remainingSeconds: pos.remainingSeconds,
          },
        });
        return;
      }
    }

    // The schedule is the source of truth for what is on. A YouTube title with
    // no file of its own never reaches the playout stream, so it is answered
    // from the schedule and the viewer's player switches to YouTube at the
    // right offset. Once its original file is processed, the channel airs the
    // file (YouTube stays for on-demand viewing).
    const { rows } = await query<{
      video_id: string | null;
      title: string;
      hls_url: string | null;
      thumbnail_url: string | null;
      youtube_video_id: string | null;
      start_time: Date;
      end_time: Date;
      is_live: boolean;
      video_offset_seconds: number;
    }>(
      `SELECT s.video_id, s.title, v.hls_url, v.thumbnail_url, s.start_time, s.end_time, s.is_live, s.video_offset_seconds,
              CASE WHEN v.status = 'ready' AND v.s3_mezzanine_key IS NULL THEN v.youtube_video_id END AS youtube_video_id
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
      videoId: row.video_id,
      title: row.title,
      hlsUrl: row.hls_url,
      thumbnail: row.thumbnail_url,
      youtubeVideoId: row.youtube_video_id,
      isLive: row.is_live,
      elapsedSeconds: (row.video_offset_seconds ?? 0) + Math.max(0, Math.floor((now - new Date(row.start_time).getTime()) / 1000)),
      remainingSeconds: Math.max(0, Math.floor((new Date(row.end_time).getTime() - now) / 1000)),
    };
    ok(res, { item });
  })
);

// GET /api/channels/:channelId/now-shopping (public) — products tagged on the
// video airing right now, so TV players can show "scan to buy" during it.
router.get(
  "/channels/:channelId/now-shopping",
  asyncHandler(async (req, res) => {
    const channelId = req.params.channelId;
    if (!isUuid(channelId)) {
      ok(res, { videoId: null, products: [], pinned: null, auction: null, flash: null, giveaway: null });
      return;
    }
    // A live host's pinned product and live auction, for TVs with no socket.
    const live = await liveSelling(channelId).catch(() => ({ pinned: null, auction: null, flash: null, giveaway: null }));
    let videoId: string | null = null;
    // How far into the airing video we are, for timed product cards.
    let positionSeconds = 0;
    const pl = (await loadPlaylists([channelId])).get(channelId);
    if (pl) {
      const pos = positionAt(pl.entries, pl.breakSeconds, pl.startedAtMs, Date.now());
      videoId = pos && pos.kind === "video" ? pos.entry.videoId : null;
      positionSeconds = pos?.elapsedSeconds ?? 0;
    } else {
      const { rows } = await query<{ video_id: string | null; start_time: Date; video_offset_seconds: number | null }>(
        `SELECT video_id, start_time, video_offset_seconds FROM schedule
          WHERE channel_id = $1 AND start_time <= NOW() AND end_time > NOW() AND NOT is_ad_break
          ORDER BY start_time ASC LIMIT 1`,
        [channelId]
      );
      videoId = rows[0]?.video_id ?? null;
      if (rows[0]) positionSeconds = Math.floor((Date.now() - +new Date(rows[0].start_time)) / 1000) + (rows[0].video_offset_seconds ?? 0);
    }
    res.set("Cache-Control", "public, max-age=5");
    if (!videoId) {
      ok(res, { videoId: null, products: [], card: null, ...live });
      return;
    }
    // The product card up right now (hand-set or automatic), so TVs and
    // phones can show it while the channel keeps playing.
    const moments = await momentsFor(videoId).catch(() => []);
    const card = moments.find((m) => positionSeconds >= m.at && positionSeconds < m.at + CARD_SECONDS) ?? null;
    const { rows } = await query<{ product_id: string; title: string; base_price_cents: number; thumbnail_url: string | null }>(
      `SELECT p.id AS product_id, p.title, p.base_price_cents, p.thumbnail_url
         FROM video_products vp JOIN products p ON p.id = vp.product_id
        WHERE vp.video_id = $1 AND p.status = 'approved'
        ORDER BY vp.is_featured DESC, vp.timestamp_seconds ASC
        LIMIT 3`,
      [videoId]
    );
    ok(res, {
      videoId,
      products: rows,
      positionSeconds,
      card: card ? { ...card, endsInSeconds: card.at + CARD_SECONDS - positionSeconds, buyUrl: `${env.FRONTEND_URL}/shop/product/${card.productId}?c=${channelId}` } : null,
      ...live,
    });
  })
);

interface LivePin { productId: string; title: string; price: number; thumbnail?: string | null }
interface LiveAuction { id: string; title: string; currentBid: number; startingBid: number; endsAt: string | null; bidUrl: string }

/** What a live host is selling on a channel right now: a pinned product and/or a live auction. */
async function liveSelling(channelId: string): Promise<{
  pinned: LivePin | null;
  auction: LiveAuction | null;
  flash: { productId: string; title: string; priceCents: number; endsAt: string } | null;
  giveaway: { title: string; endsAt: string; enterUrl: string } | null;
}> {
  const raw = await redisClient.get(`pinnedproduct:${channelId}`);
  let pinned: LivePin | null = null;
  if (raw) {
    const p = JSON.parse(raw) as LivePin;
    pinned = { productId: p.productId, title: p.title, price: p.price, thumbnail: p.thumbnail ?? null };
  }
  let auction: LiveAuction | null = null;
  const id = await redisClient.get(`haggle:active:${channelId}`);
  if (id) {
    const h = await redisClient.hmget(`haggle:auction:${id}`, "status", "currentBid", "startingBid", "endsAt");
    if (h[0] === "live") {
      const { rows } = await query<{ title: string; slug: string; ends_at: Date | null }>(
        `SELECT a.title, c.slug, a.ends_at FROM haggle_auctions a JOIN channels c ON c.id = a.channel_id WHERE a.id = $1`,
        [id]
      );
      const r = rows[0];
      if (r) {
        const endsMs = Number(h[3]);
        auction = {
          id,
          title: r.title,
          currentBid: Number(h[1]) || 0,
          startingBid: Number(h[2]) || 0,
          endsAt: endsMs ? new Date(endsMs).toISOString() : r.ends_at ? r.ends_at.toISOString() : null,
          bidUrl: `${env.FRONTEND_URL}/live/${r.slug}?src=tv`,
        };
      }
    }
  }
  // A flash sale or a giveaway also shows on TVs as a QR code.
  let flash: { productId: string; title: string; priceCents: number; endsAt: string } | null = null;
  const fsId = await redisClient.get(`flashsale:active:${channelId}`);
  if (fsId) {
    const { rows } = await query<{ product_id: string; title: string; sale_price_cents: number; ends_at: Date }>(
      `SELECT f.product_id, p.title, f.sale_price_cents, f.ends_at FROM flash_sales f JOIN products p ON p.id=f.product_id
        WHERE f.id=$1 AND f.is_active`,
      [fsId]
    );
    const f = rows[0];
    if (f) flash = { productId: f.product_id, title: f.title, priceCents: f.sale_price_cents, endsAt: f.ends_at.toISOString() };
  }
  let giveaway: { title: string; endsAt: string; enterUrl: string } | null = null;
  const gId = await redisClient.get(`giveaway:active:${channelId}`);
  if (gId) {
    const { rows } = await query<{ title: string; ends_at: Date; slug: string }>(
      `SELECT g.title, g.ends_at, c.slug FROM giveaways g JOIN channels c ON c.id=g.channel_id WHERE g.id=$1 AND g.status='live'`,
      [gId]
    );
    const g = rows[0];
    if (g) giveaway = { title: g.title, endsAt: g.ends_at.toISOString(), enterUrl: `${env.FRONTEND_URL}/live/${g.slug}?src=tv` };
  }
  return { pinned, auction, flash, giveaway };
}

/** Phone push: "<channel> is live". Public channels only; once per 30 minutes. */
async function notifyLive(channelId: string, title: string): Promise<void> {
  const { rows } = await query<{ name: string; slug: string }>(
    `SELECT c.name, c.slug FROM channels c WHERE c.id = $1 AND ${publicChannel("c")}`,
    [channelId]
  );
  const ch = rows[0];
  if (!ch) return;
  await pushOnce(`live:${channelId}`, 30 * 60, "live", {
    title: `${ch.name} is live`,
    body: title,
    data: { path: `/live/${ch.slug}` },
  });
}

export default router;
