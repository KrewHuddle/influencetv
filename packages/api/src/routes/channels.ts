import { Router, type Router as ExpressRouter } from "express";
import { query } from "../config/database";
import { redisClient } from "../config/redis";
import { asyncHandler } from "../utils/asyncHandler";
import { ok } from "../utils/response";
import { notFound } from "../middleware/errorHandler";
import { loadPlaylists, positionTitle } from "../services/playlists";
import { positionAt, slotsBetween } from "../services/playlistClock";
import { publicChannel } from "../services/channelStatus";
import { factoryVideoAllowed } from "../services/factory/distribution";
import { SPOTLIGHT_SQL } from "../services/planLimits";
import { optionalAuth } from "../middleware/auth";
import { hideLocked } from "../services/transit";
import type { AuthedRequest } from "../types";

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
    const { rows } = await query<Record<string, unknown> & { id: string; title: string; product_id: string; starting_bid_cents: number; bid_increment_cents: number }>(
      "SELECT * FROM haggle_auctions WHERE id=$1",
      [auctionId]
    );
    const live = await redisClient.hgetall(`haggle:auction:${auctionId}`);
    const a = rows[0];
    let image: string | null = null;
    let digital = false;
    if (a) {
      const p = await query<{ thumbnail_url: string | null; is_digital: boolean }>(
        "SELECT thumbnail_url, is_digital FROM products WHERE id=$1",
        [a.product_id]
      );
      image = p.rows[0]?.thumbnail_url ?? null;
      digital = Boolean(p.rows[0]?.is_digital);
    }
    const winnerId = live.currentWinner || null;
    const winnerName = winnerId
      ? (await query<{ n: string | null }>("SELECT COALESCE(display_name, username) AS n FROM users WHERE id=$1", [winnerId])).rows[0]?.n ?? null
      : null;
    // Same names the live bid panel gets from the socket, plus the raw row.
    ok(res, {
      auction: a ? { ...a, startingBid: a.starting_bid_cents, increment: a.bid_increment_cents, image, digital } : null,
      live: Object.keys(live).length
        ? {
            ...live,
            currentBid: Number(live.currentBid) || null,
            endsAt: Number(live.endsAt) || null,
            bidCount: Number(live.bidCount) || 0,
            currentWinner: winnerName,
            currentWinnerId: winnerId,
            shippingNote: live.shippingNote || null,
            suddenDeath: live.suddenDeath === "1",
          }
        : null,
    });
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
  -- Fills itself with videos of a length (Transit TV): watched as a feed.
  (c.auto_min_seconds IS NOT NULL) AS is_feed,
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
// GET /api/channels/slug/:slug/feed?offset=&limit= — an automatic channel's
// videos (Transit TV), ready to play one after another in a vertical feed:
// a show's episodes together and in order.
router.get(
  "/slug/:slug/feed",
  optionalAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const limit = Math.min(30, Math.max(1, Number(req.query.limit) || 12));
    const offset = Math.max(0, Number(req.query.offset) || 0);
    const ch = await query<{ id: string; name: string; slug: string; description: string | null }>(
      `SELECT c.id, c.name, c.slug, c.description FROM channels c
        WHERE c.slug = $1 AND c.auto_min_seconds IS NOT NULL AND ${publicChannel("c")}`,
      [req.params.slug]
    );
    if (!ch.rows[0]) throw notFound("Channel not found");
    const { rows } = await query(
      `SELECT v.id, v.title, LEFT(v.description, 300) AS description, v.hls_url, v.youtube_video_id,
              v.thumbnail_url, v.duration_seconds, v.is_vertical,
              sh.title AS show_title, sh.slug AS show_slug, se.number AS season_number, v.episode_number,
              src.name AS from_channel_name, src.slug AS from_channel_slug
         FROM channel_playlist_items p
         JOIN videos v ON v.id = p.video_id AND v.status = 'ready'
          AND ${factoryVideoAllowed("influence_tv")}
         LEFT JOIN shows sh ON sh.id = v.show_id AND sh.status = 'published'
         LEFT JOIN show_seasons se ON se.id = v.season_id
         LEFT JOIN channels src ON src.id = COALESCE(v.channel_id, (
           SELECT cm.channel_id FROM channel_members cm WHERE cm.user_id = v.creator_id ORDER BY cm.created_at LIMIT 1))
        WHERE p.channel_id = $1
        ORDER BY p.position, p.created_at
        LIMIT $2 OFFSET $3`,
      [ch.rows[0].id, limit + 1, offset]
    );
    ok(res, {
      channel: ch.rows[0],
      // Transit TV episodes past a show's free ones play only once unlocked.
      items: await hideLocked(req.user?.id ?? null, rows.slice(0, limit) as Array<{ id: string; hls_url: string | null }>),
      nextOffset: rows.length > limit ? offset + limit : null,
    });
  })
);

router.get(
  "/slug/:slug",
  asyncHandler(async (req, res) => {
    const { rows } = await query(
      `SELECT
         c.id, c.name, c.slug, c.genre, c.status,
         c.artwork_url AS thumbnail_url,
         c.banner_url, c.description,
         c.hls_output_url, c.viewer_count, c.requires_premium, c.is_main, c.mode,
         (c.auto_min_seconds IS NOT NULL) AS is_feed,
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
