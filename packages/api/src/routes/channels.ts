import { Router, type Router as ExpressRouter } from "express";
import { query } from "../config/database";
import { redisClient } from "../config/redis";
import { asyncHandler } from "../utils/asyncHandler";
import { ok } from "../utils/response";
import { notFound } from "../middleware/errorHandler";
import { loadPlaylists, positionTitle } from "../services/playlists";
import { positionAt, slotsBetween } from "../services/playlistClock";
import { publicChannel } from "../services/channelStatus";
import { SPOTLIGHT_SQL } from "../services/planLimits";

/** Playlist channels have no schedule rows: fill "on now" from their clock. */
async function withPlaylistNow<T extends { id: string; mode?: string; current_show?: string | null }>(rows: T[]): Promise<T[]> {
  const ids = rows.filter((r) => r.mode === "playlist").map((r) => r.id);
  if (ids.length === 0) return rows;
  const lists = await loadPlaylists(ids);
  const now = Date.now();
  return rows.map((r) => {
    const pl = lists.get(r.id);
    if (!pl) return r;
    const pos = positionAt(pl.entries, pl.breakSeconds, pl.startedAtMs, now);
    return { ...r, current_show: pos ? positionTitle(pos) : null };
  });
}

const router: ExpressRouter = Router();

// GET /api/channels/:channelId/haggle/active — the auction live on a channel now.
router.get(
  "/:channelId/haggle/active",
  asyncHandler(async (req, res) => {
    const auctionId = await redisClient.get(`haggle:active:${req.params.channelId}`);
    if (!auctionId) {
      ok(res, { auction: null });
      return;
    }
    const { rows } = await query("SELECT * FROM haggle_auctions WHERE id=$1", [auctionId]);
    const live = await redisClient.hgetall(`haggle:auction:${auctionId}`);
    ok(res, { auction: rows[0] ?? null, live: Object.keys(live).length ? live : null });
  })
);

// Shared column list for a channel card, with a derived 1-based channel number
// (schema has no explicit number) and the currently-airing show title.
const CHANNEL_SELECT = `
  c.id, c.name, c.slug, c.genre, c.status,
  c.artwork_url  AS thumbnail_url,
  c.banner_url,
  c.hls_output_url,
  c.viewer_count,
  c.requires_premium,
  c.is_main,
  c.mode,
  (row_number() OVER (ORDER BY c.created_at))::int AS number,
  np.title AS current_show
`;

const NOW_PLAYING_LATERAL = `
  LEFT JOIN LATERAL (
    SELECT s.title
    FROM schedule s
    WHERE s.channel_id = c.id
      AND s.start_time <= NOW()
      AND s.end_time   >  NOW()
    ORDER BY s.start_time DESC
    LIMIT 1
  ) np ON true
`;

// GET /api/channels — list all channels (live first), for the home rail.
router.get(
  "/",
  asyncHandler(async (req, res) => {
    const liveOnly = req.query.live === "true" || req.query.status === "active";
    const { rows } = await query(
      `SELECT ${CHANNEL_SELECT}
       FROM channels c
       ${NOW_PLAYING_LATERAL}
       WHERE ${publicChannel("c")} ${liveOnly ? "AND c.status = 'active'" : ""}
       ORDER BY c.is_main DESC, ${SPOTLIGHT_SQL("c")} DESC, (c.mode = 'live') DESC, (c.status = 'active') DESC, number ASC`
    );
    ok(res, { channels: await withPlaylistNow(rows as Array<{ id: string; mode?: string; current_show?: string | null }>) });
  })
);

// GET /api/channels/guide — EPG grid: each channel + its upcoming schedule blocks.
router.get(
  "/guide",
  asyncHandler(async (_req, res) => {
    const { rows } = await query(
      `SELECT
         c.id, c.name, c.slug, c.genre, c.status, c.mode,
         (row_number() OVER (ORDER BY c.created_at))::int AS number,
         COALESCE((
           SELECT json_agg(json_build_object(
             'id',         s.id,
             'title',      s.title,
             'start_time', s.start_time,
             'end_time',   s.end_time,
             'genre',      c.genre
           ) ORDER BY s.start_time)
           FROM schedule s
           WHERE s.channel_id = c.id
             AND s.end_time   > NOW()
             AND s.start_time < NOW() + interval '12 hours'
         ), '[]'::json) AS items
       FROM channels c
       WHERE c.mode IN ('live', 'playlist') AND ${publicChannel("c")}
       ORDER BY c.is_main DESC, ${SPOTLIGHT_SQL("c")} DESC, number ASC`
    );
    // A playlist channel's guide row comes from its clock, not the schedule.
    const lists = await loadPlaylists(rows.filter((r) => r.mode === "playlist").map((r) => r.id as string));
    const now = Date.now();
    for (const r of rows) {
      const pl = lists.get(r.id as string);
      if (!pl) continue;
      r.items = slotsBetween(pl.entries, pl.breakSeconds, pl.startedAtMs, now, now + 12 * 3600_000)
        .filter((s) => s.kind === "video")
        .map((s) => ({
          id: `${s.entry.videoId}:${s.startMs}`,
          title: s.entry.title,
          start_time: new Date(s.startMs).toISOString(),
          end_time: new Date(s.endMs).toISOString(),
          genre: r.genre,
        }));
    }
    ok(res, { channels: rows });
  })
);

// GET /api/channels/slug/:slug — single channel for the player page.
router.get(
  "/slug/:slug",
  asyncHandler(async (req, res) => {
    const { rows } = await query(
      `SELECT
         c.id, c.name, c.slug, c.genre, c.status,
         c.artwork_url AS thumbnail_url,
         c.banner_url, c.description,
         c.hls_output_url, c.viewer_count, c.requires_premium, c.is_main, c.mode,
         (SELECT COUNT(*)::int + 1 FROM channels c2 WHERE c2.created_at < c.created_at) AS number,
         np.title AS current_show
       FROM channels c
       ${NOW_PLAYING_LATERAL}
       WHERE c.slug = $1 AND ${publicChannel("c")}
       LIMIT 1`,
      [req.params.slug]
    );
    if (!rows[0]) throw notFound("This channel isn’t available right now");
    ok(res, { channel: (await withPlaylistNow(rows as Array<{ id: string; mode?: string; current_show?: string | null }>))[0] });
  })
);

export default router;
