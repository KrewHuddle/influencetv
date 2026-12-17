import { Router, type Router as ExpressRouter } from "express";
import { query } from "../config/database";
import { asyncHandler } from "../utils/asyncHandler";
import { ok } from "../utils/response";
import { parsePagination } from "../utils/pagination";
import { searchTerms } from "../utils/searchTerms";
import { notAdVideo, publicChannel, videoChannelPublic } from "../services/channelStatus";
import { factoryVideoAllowed } from "../services/factory/distribution";

// Factory (Transit TV) episodes are listed here only when their series was
// sent to Influence TV On Demand.
const ON_DEMAND = factoryVideoAllowed("influence_tv");

const router: ExpressRouter = Router();

const SORTS: Record<string, string> = {
  new: "v.published_at DESC NULLS LAST, v.created_at DESC",
  popular: "v.view_count DESC",
  trending: "(v.view_count + v.like_count * 3) DESC, v.created_at DESC",
};

// The channel a title belongs to: the one it was imported or filed under, else
// the channel its uploader is a member of.
const CHANNEL_OF = `COALESCE(v.channel_id, (
  SELECT cm.channel_id FROM channel_members cm
  WHERE cm.user_id = v.creator_id ORDER BY cm.created_at LIMIT 1))`;
// ?exclude_channel=<slug> — leave out one channel's titles, including ones an
// automatic channel (Transit TV) only carries in its playlist. TV apps use it to
// keep Transit TV's micro dramas in their own app.
function excludeChannel(raw: unknown): string {
  const slug = typeof raw === "string" ? raw.trim() : "";
  if (!/^[a-z0-9-]{1,80}$/.test(slug)) return "";
  return `AND NOT (${CHANNEL_OF} IS NOT DISTINCT FROM (SELECT id FROM channels WHERE slug = '${slug}')
    OR EXISTS (SELECT 1 FROM channel_playlist_items xpi JOIN channels xpc ON xpc.id = xpi.channel_id
               WHERE xpi.video_id = v.id AND xpc.slug = '${slug}'))`;
}
const TALL = "(v.is_vertical IS TRUE OR (v.is_vertical IS NULL AND v.title ILIKE '%#shorts%'))";
const VIDEO_COLUMNS = `
  v.id, v.title, v.thumbnail_url, v.duration_seconds, v.view_count,
  v.genre, v.type, v.youtube_video_id, v.is_vertical,
  LEFT(v.description, 240) AS description,
  v.is_patron_exclusive AS is_patron,
  v.is_premium,
  u.display_name AS creator_name,
  u.username     AS creator_username`;

// GET /api/browse/by-channel?limit=&shape=&playable=
// On demand, organised by channel: every channel that has ready titles, in
// channel-number order, each with its newest titles. Titles that belong to no
// channel come back under `unassigned`.
router.get(
  "/by-channel",
  asyncHandler(async (req, res) => {
    const per = Math.min(40, Math.max(1, Number(req.query.limit) || 20));
    const shape = req.query.shape === "tall" ? `AND ${TALL}` : req.query.shape === "wide" ? `AND NOT ${TALL}` : "";
    // TV apps that can't show YouTube's player (Roku) ask for ?playable=native.
    const native = req.query.playable === "native" ? "AND v.youtube_video_id IS NULL" : "";
    const exclude = excludeChannel(req.query.exclude_channel);
    const { rows } = await query(
      `SELECT * FROM (
         SELECT ${VIDEO_COLUMNS},
           c.id AS channel_id, c.name AS channel_name, c.slug AS channel_slug,
           c.number AS channel_number, c.genre AS channel_genre,
           c.artwork_url AS channel_thumbnail_url,
           ROW_NUMBER() OVER (
             PARTITION BY c.id ORDER BY v.published_at DESC NULLS LAST, v.created_at DESC
           ) AS rn
         FROM videos v
         JOIN users u ON u.id = v.creator_id
         LEFT JOIN (
           SELECT ch.*, (row_number() OVER (ORDER BY ch.created_at))::int AS number FROM channels ch
         ) c ON c.id = ${CHANNEL_OF}
         WHERE v.status = 'ready' ${shape} ${native} ${exclude} AND ${videoChannelPublic(CHANNEL_OF)} AND ${notAdVideo()} AND ${ON_DEMAND}
       ) t
       WHERE t.rn <= $1
       ORDER BY t.channel_number NULLS LAST, t.channel_name, t.rn`,
      [per]
    );

    const groups = new Map<string, { channel: Record<string, unknown>; items: unknown[] }>();
    const unassigned: unknown[] = [];
    for (const r of rows) {
      const { rn: _rn, channel_id, channel_name, channel_slug, channel_number, channel_genre, channel_thumbnail_url, ...video } = r;
      if (!channel_id) {
        unassigned.push(video);
        continue;
      }
      if (!groups.has(channel_id)) {
        groups.set(channel_id, {
          channel: { id: channel_id, name: channel_name, slug: channel_slug, number: channel_number, genre: channel_genre, thumbnail_url: channel_thumbnail_url },
          items: [],
        });
      }
      groups.get(channel_id)!.items.push(video);
    }
    ok(res, { channels: [...groups.values()], unassigned });
  })
);

// GET /api/browse/search?q=&playable=
// One search across the network: channels by name or genre, and ready titles
// by title, description, creator, channel or original YouTube channel.
// Titles whose name matches come first.
router.get(
  "/search",
  asyncHandler(async (req, res) => {
    const q = ((req.query.q as string) ?? "").trim().slice(0, 80);
    if (q.length < 2) return ok(res, { q, channels: [], items: [] });
    const native = req.query.playable === "native" ? "AND v.youtube_video_id IS NULL" : "";
    const exclude = excludeChannel(req.query.exclude_channel);
    const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;

    const [channels, videos] = await Promise.all([
      query(
        `SELECT * FROM (
           SELECT c.id, c.name, c.slug, c.genre, c.status, c.description,
                  c.artwork_url AS thumbnail_url, c.banner_url,
                  (row_number() OVER (ORDER BY c.created_at))::int AS number
           FROM channels c
           WHERE ${publicChannel("c")}
         ) c
         WHERE c.name ILIKE $1 OR c.genre ILIKE $1 OR c.description ILIKE $1
         ORDER BY (c.name ILIKE $1) DESC, c.number
         LIMIT 12`,
        [like]
      ),
      query(
        `SELECT ${VIDEO_COLUMNS}, c.name AS channel_name, c.slug AS channel_slug
         FROM videos v
         JOIN users u ON u.id = v.creator_id
         LEFT JOIN channels c ON c.id = ${CHANNEL_OF}
         WHERE v.status = 'ready' ${native} ${exclude} AND ${videoChannelPublic(CHANNEL_OF)} AND ${notAdVideo()} AND ${ON_DEMAND}
           AND (v.title ILIKE $1 OR v.description ILIKE $1 OR u.display_name ILIKE $1
                OR c.name ILIKE $1 OR v.youtube_channel_title ILIKE $1 OR v.genre ILIKE $1)
         ORDER BY (v.title ILIKE $1) DESC, v.published_at DESC NULLS LAST, v.created_at DESC
         LIMIT 60`,
        [like]
      ),
    ]);
    ok(res, { q, channels: channels.rows, items: videos.rows });
  })
);

// GET /api/browse?sort=&genre=&category=&q=&channel=&playable=&shape=&page=&limit=
// Public catalogue of ready videos, joined to their creator.
router.get(
  "/",
  asyncHandler(async (req, res) => {
    const { limit, offset } = parsePagination(req.query);
    const sort = SORTS[(req.query.sort as string) ?? "new"] ?? SORTS.new;
    const genre = (req.query.genre as string) || (req.query.category as string) || "";
    const q = ((req.query.q as string) ?? "").trim();

    // Titles of channels that are suspended or not yet approved stay hidden.
    const where: string[] = ["v.status = 'ready'", videoChannelPublic(CHANNEL_OF), ON_DEMAND];
    // Advertisers' spots aren't titles to watch; the ad picker asks for them (?ads=include).
    if (req.query.ads !== "include") where.push(notAdVideo());
    const params: unknown[] = [];

    // Clients that can't show YouTube's player (the TV app) ask for titles
    // they can play natively: ?playable=native
    if (req.query.playable === "native") where.push("v.youtube_video_id IS NULL");
    const exclude = excludeChannel(req.query.exclude_channel);
    if (exclude) where.push(exclude.replace(/^AND /, ""));

    // ?shape=wide | tall — widescreen titles, or portrait ones (Shorts and
    // phone-shot episodes). A title whose shape isn't known yet counts as wide
    // unless it calls itself a Short.
    if (req.query.shape === "tall") where.push(TALL);
    else if (req.query.shape === "wide") where.push(`NOT ${TALL}`);

    if (genre && genre.toLowerCase() !== "all") {
      params.push(genre);
      where.push(`v.genre ILIKE $${params.length}`);
    }
    // ?channel=<slug> — only that channel's titles.
    const channel = ((req.query.channel as string) ?? "").trim();
    if (channel) {
      params.push(channel);
      // An automatic channel (Transit TV) shows the videos it carries.
      where.push(`(${CHANNEL_OF} = (SELECT id FROM channels WHERE slug = $${params.length})
        OR EXISTS (SELECT 1 FROM channel_playlist_items pi JOIN channels pc ON pc.id = pi.channel_id
                    WHERE pi.video_id = v.id AND pc.slug = $${params.length} AND pc.auto_min_seconds IS NOT NULL))`);
    }
    // Every word has to appear, in any order, so "sunday nights feature film"
    // finds "Sunday Nights | Feature Film".
    for (const term of searchTerms(q)) {
      params.push(term);
      where.push(
        `(v.title ILIKE $${params.length} OR v.description ILIKE $${params.length} OR u.display_name ILIKE $${params.length})`
      );
    }

    params.push(limit);
    const limitIdx = params.length;
    params.push(offset);
    const offsetIdx = params.length;

    // ?mix=1 — take turns between channels (each channel's newest, then each
    // channel's next, ...) so one channel with a big import can't fill the list.
    const mixed = req.query.mix === "1" || req.query.mix === "true";
    const { rows } = mixed
      ? await query(
          `SELECT id, title, thumbnail_url, duration_seconds, view_count, genre, type,
                  youtube_video_id, is_vertical, description, is_patron, is_premium,
                  creator_name, creator_username, channel_name, channel_slug
             FROM (
               SELECT ${VIDEO_COLUMNS},
                      c.name AS channel_name, c.slug AS channel_slug,
                      ROW_NUMBER() OVER (PARTITION BY ${CHANNEL_OF} ORDER BY ${sort}) AS turn,
                      ROW_NUMBER() OVER (ORDER BY ${sort}) AS ord
                 FROM videos v
                 JOIN users u ON u.id = v.creator_id
                 LEFT JOIN channels c ON c.id = ${CHANNEL_OF}
                WHERE ${where.join(" AND ")}
             ) t
            ORDER BY turn, ord
            LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
          params
        )
      : await query(
          `SELECT ${VIDEO_COLUMNS}
           FROM videos v
           JOIN users u ON u.id = v.creator_id
           WHERE ${where.join(" AND ")}
           ORDER BY ${sort}
           LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
          params
        );

    ok(res, { items: rows });
  })
);

export default router;
