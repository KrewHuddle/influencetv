import { Router, type Router as ExpressRouter } from "express";
import { z } from "zod";
import { query, transaction } from "../config/database";
import { authenticate, optionalAuth } from "../middleware/auth";
import { hideLocked } from "../services/transit";
import {
  filterToChannelLibrary,
  getChannelAccess,
  isUuid,
  requireChannelAccess,
  type ChannelScopedRequest,
} from "../middleware/channelAccess";
import { badRequest, forbidden, notFound } from "../middleware/errorHandler";
import { asyncHandler } from "../utils/asyncHandler";
import { ok } from "../utils/response";
import { pushNewEpisodes } from "../services/push";
import { validateBody } from "../utils/validate";
import { publicChannel } from "../services/channelStatus";
import { factoryShowAllowed } from "../services/factory/distribution";
import { slugify } from "../services/channelOnboarding";
import { artUpload, imageFromRequest, storeArt } from "../services/artStorage";
import type { AuthedRequest } from "../types";

// Shows: a channel's library as Show → Season → Episodes.
//   Studio (the channel's team, or network staff): /api/shows/studio/...
//   Viewers: GET /api/shows and GET /api/shows/:slug

const router: ExpressRouter = Router();

const SHOW_COLUMNS = `s.id, s.channel_id, s.title, s.slug, s.description, s.genre, s.poster_url,
  s.banner_url, s.status, s.created_at, s.updated_at`;

// A video viewers may watch as an episode.
const PLAYABLE = "v.status = 'ready'";

/** The show and the caller's access to it (its channel decides). */
async function showFor(req: AuthedRequest, showId: string) {
  if (!isUuid(showId)) throw notFound("Show not found");
  const { rows } = await query<{ id: string; channel_id: string; slug: string; title: string }>(
    "SELECT id, channel_id, slug, title FROM shows WHERE id = $1",
    [showId]
  );
  const show = rows[0];
  if (!show) throw notFound("Show not found");
  const access = await getChannelAccess(req.user!, show.channel_id);
  if (!access) throw forbidden("You don't manage this channel");
  return { show, access };
}

async function uniqueSlug(title: string, exceptId?: string): Promise<string> {
  const base = slugify(title) || "show";
  for (let i = 0; i < 50; i++) {
    const slug = i === 0 ? base : `${base}-${i + 1}`;
    if (slug === "studio") continue;
    const { rowCount } = await query("SELECT 1 FROM shows WHERE slug = $1 AND ($2::uuid IS NULL OR id <> $2)", [slug, exceptId ?? null]);
    if (!rowCount) return slug;
  }
  return `${base}-${Date.now().toString(36)}`;
}

/** A show's seasons and episodes, in order. `all` includes videos still processing. */
async function showTree(showId: string, all: boolean) {
  const [seasons, episodes] = await Promise.all([
    query<{ id: string; number: number; title: string | null }>(
      "SELECT id, number, title FROM show_seasons WHERE show_id = $1 ORDER BY number",
      [showId]
    ),
    query<{ id: string; season_id: string | null; episode_number: number | null }>(
      `SELECT v.id, v.title, v.description, v.thumbnail_url, v.duration_seconds, v.status, v.type,
              v.season_id, v.episode_number, v.is_premium, v.is_patron_exclusive, v.youtube_video_id, v.is_vertical,
              v.published_at, v.created_at
         FROM videos v
        WHERE v.show_id = $1 ${all ? "" : `AND ${PLAYABLE}`}
        ORDER BY v.episode_number NULLS LAST, v.published_at NULLS LAST, v.created_at`,
      [showId]
    ),
  ]);
  const bySeason = new Map<string | null, typeof episodes.rows>();
  for (const e of episodes.rows) {
    const k = e.season_id ?? null;
    bySeason.set(k, [...(bySeason.get(k) ?? []), e]);
  }
  return {
    seasons: seasons.rows.map((s) => ({ ...s, episodes: bySeason.get(s.id) ?? [] })),
    // Episodes not in any season (a show without seasons keeps them all here).
    episodes: bySeason.get(null) ?? [],
    episodeCount: episodes.rows.length,
  };
}

// ── studio ──────────────────────────────────────────────────────────────────

const studio: ExpressRouter = Router();
studio.use(authenticate);
const anyMember = requireChannelAccess();

const showFields = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(4000).nullable().optional(),
  genre: z.string().trim().max(100).nullable().optional(),
});

// GET /api/shows/studio/channel/:channelId — the channel's shows.
studio.get(
  "/channel/:channelId",
  anyMember,
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    const { rows } = await query(
      `SELECT ${SHOW_COLUMNS},
              (SELECT COUNT(*)::int FROM videos v WHERE v.show_id = s.id) AS episode_count,
              (SELECT COUNT(*)::int FROM show_seasons x WHERE x.show_id = s.id) AS season_count
         FROM shows s WHERE s.channel_id = $1 ORDER BY s.title`,
      [req.params.channelId]
    );
    ok(res, rows);
  })
);

// POST /api/shows/studio/channel/:channelId { title, description?, genre? }
studio.post(
  "/channel/:channelId",
  anyMember,
  validateBody(showFields.strict()),
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    const b = req.body as z.infer<typeof showFields>;
    const { rows } = await query(
      `INSERT INTO shows (channel_id, title, slug, description, genre, created_by)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${SHOW_COLUMNS.replace(/s\./g, "")}`,
      [req.params.channelId, b.title, await uniqueSlug(b.title), b.description ?? null, b.genre ?? null, req.user!.id]
    );
    ok(res, rows[0], 201);
  })
);

// GET /api/shows/studio/:showId — the show with every episode, in any state.
studio.get(
  "/:showId",
  asyncHandler(async (req: AuthedRequest, res) => {
    const { show } = await showFor(req, req.params.showId);
    const { rows } = await query(`SELECT ${SHOW_COLUMNS} FROM shows s WHERE s.id = $1`, [show.id]);
    ok(res, { ...rows[0], ...(await showTree(show.id, true)) });
  })
);

// PATCH /api/shows/studio/:showId { title?, description?, genre?, status? }
studio.patch(
  "/:showId",
  validateBody(showFields.partial().extend({ status: z.enum(["draft", "published"]).optional() }).strict()),
  asyncHandler(async (req: AuthedRequest, res) => {
    const { show } = await showFor(req, req.params.showId);
    const b = req.body as Partial<z.infer<typeof showFields>> & { status?: "draft" | "published" };
    const sets: string[] = [];
    const vals: unknown[] = [];
    const set = (col: string, v: unknown) => {
      vals.push(v);
      sets.push(`${col} = $${vals.length}`);
    };
    if (b.title !== undefined) {
      set("title", b.title);
      set("slug", await uniqueSlug(b.title, show.id));
    }
    if (b.description !== undefined) set("description", b.description);
    if (b.genre !== undefined) set("genre", b.genre);
    if (b.status !== undefined) {
      if (b.status === "published") {
        const { rows } = await query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM videos v WHERE v.show_id = $1 AND v.status IN ('ready', 'scheduled')`, [show.id]);
        if (!rows[0].n) throw badRequest("Add at least one ready episode before publishing", "NO_EPISODES");
      }
      set("status", b.status);
    }
    if (!sets.length) throw badRequest("Nothing to update");
    vals.push(show.id);
    const { rows } = await query(
      `UPDATE shows s SET ${sets.join(", ")}, updated_at = NOW() WHERE s.id = $${vals.length} RETURNING ${SHOW_COLUMNS}`,
      vals
    );
    ok(res, rows[0]);
  })
);

// DELETE /api/shows/studio/:showId — the show goes; its videos stay in the library.
studio.delete(
  "/:showId",
  asyncHandler(async (req: AuthedRequest, res) => {
    const { show } = await showFor(req, req.params.showId);
    await transaction(async (c) => {
      await c.query("UPDATE videos SET show_id = NULL, season_id = NULL, episode_number = NULL WHERE show_id = $1", [show.id]);
      await c.query("DELETE FROM shows WHERE id = $1", [show.id]);
    });
    ok(res, { deleted: true });
  })
);

// POST /api/shows/studio/:showId/art/:kind (poster | banner) — file "image" or { url }.
studio.post(
  "/:showId/art/:kind",
  artUpload.single("image"),
  asyncHandler(async (req: AuthedRequest, res) => {
    const kind = req.params.kind;
    if (kind !== "poster" && kind !== "banner") throw badRequest("kind must be poster or banner");
    const { show } = await showFor(req, req.params.showId);
    const { bytes, type } = await imageFromRequest(req);
    const url = await storeArt(`show-art/${show.id}/${kind}`, bytes, type);
    await query(`UPDATE shows SET ${kind === "poster" ? "poster_url" : "banner_url"} = $2, updated_at = NOW() WHERE id = $1`, [show.id, url]);
    ok(res, { url }, 201);
  })
);

// POST /api/shows/studio/:showId/seasons { number?, title? } — next number by default.
studio.post(
  "/:showId/seasons",
  validateBody(z.object({ number: z.number().int().min(1).max(999).optional(), title: z.string().trim().max(200).nullable().optional() }).strict()),
  asyncHandler(async (req: AuthedRequest, res) => {
    const { show } = await showFor(req, req.params.showId);
    let number = req.body.number as number | undefined;
    if (!number) {
      const { rows } = await query<{ n: number }>("SELECT COALESCE(MAX(number), 0) + 1 AS n FROM show_seasons WHERE show_id = $1", [show.id]);
      number = rows[0].n;
    }
    try {
      const { rows } = await query(
        "INSERT INTO show_seasons (show_id, number, title) VALUES ($1, $2, $3) RETURNING id, number, title",
        [show.id, number, req.body.title ?? null]
      );
      ok(res, rows[0], 201);
    } catch (err) {
      if ((err as { code?: string }).code === "23505") throw badRequest(`There is already a season ${number}`, "SEASON_EXISTS");
      throw err;
    }
  })
);

// PATCH /api/shows/studio/:showId/seasons/:seasonId { number?, title? }
studio.patch(
  "/:showId/seasons/:seasonId",
  validateBody(z.object({ number: z.number().int().min(1).max(999).optional(), title: z.string().trim().max(200).nullable().optional() }).strict()),
  asyncHandler(async (req: AuthedRequest, res) => {
    const { show } = await showFor(req, req.params.showId);
    if (!isUuid(req.params.seasonId)) throw notFound("Season not found");
    try {
      const { rows } = await query(
        `UPDATE show_seasons SET number = COALESCE($3, number), title = CASE WHEN $4 THEN $5 ELSE title END
          WHERE id = $1 AND show_id = $2 RETURNING id, number, title`,
        [req.params.seasonId, show.id, req.body.number ?? null, req.body.title !== undefined, req.body.title ?? null]
      );
      if (!rows[0]) throw notFound("Season not found");
      ok(res, rows[0]);
    } catch (err) {
      if ((err as { code?: string }).code === "23505") throw badRequest(`There is already a season ${req.body.number}`, "SEASON_EXISTS");
      throw err;
    }
  })
);

// DELETE /api/shows/studio/:showId/seasons/:seasonId — its episodes stay in the show, without a season.
studio.delete(
  "/:showId/seasons/:seasonId",
  asyncHandler(async (req: AuthedRequest, res) => {
    const { show } = await showFor(req, req.params.showId);
    if (!isUuid(req.params.seasonId)) throw notFound("Season not found");
    await transaction(async (c) => {
      await c.query("UPDATE videos SET season_id = NULL WHERE season_id = $1 AND show_id = $2", [req.params.seasonId, show.id]);
      const r = await c.query("DELETE FROM show_seasons WHERE id = $1 AND show_id = $2", [req.params.seasonId, show.id]);
      if (!r.rowCount) throw notFound("Season not found");
    });
    ok(res, { deleted: true });
  })
);

// PUT /api/shows/studio/:showId/episodes
//   { groups: [{ seasonId: string | null, videoIds: string[] }] }
// The show's whole episode list, in order: adds, removes, reorders and moves
// between seasons in one go. Videos left out are taken out of the show.
studio.put(
  "/:showId/episodes",
  validateBody(
    z.object({
      groups: z.array(z.object({ seasonId: z.string().uuid().nullable(), videoIds: z.array(z.string().uuid()).max(2000) })).max(200),
    }).strict()
  ),
  asyncHandler(async (req: AuthedRequest, res) => {
    const { show, access } = await showFor(req, req.params.showId);
    const groups = req.body.groups as { seasonId: string | null; videoIds: string[] }[];
    const all = groups.flatMap((g) => g.videoIds);
    if (new Set(all).size !== all.length) throw badRequest("An episode is listed twice", "DUPLICATE");

    const seasonIds = groups.map((g) => g.seasonId).filter((x): x is string => !!x);
    if (seasonIds.length) {
      const { rows } = await query<{ id: string }>("SELECT id FROM show_seasons WHERE show_id = $1 AND id = ANY($2)", [show.id, seasonIds]);
      if (rows.length !== new Set(seasonIds).size) throw badRequest("That season isn't in this show", "BAD_SEASON");
    }
    // A channel's team files its own channel's videos; staff can file any.
    if (access !== "staff" && all.length) {
      const allowed = await filterToChannelLibrary(show.channel_id, all);
      if (allowed.size !== all.length) throw forbidden("Some of those videos aren't in this channel's library");
    } else if (all.length) {
      const { rows } = await query<{ n: number }>("SELECT COUNT(*)::int AS n FROM videos WHERE id = ANY($1)", [all]);
      if (rows[0].n !== all.length) throw notFound("Some of those videos don't exist");
    }

    // Episodes new to this show, for the "new episode" push.
    const before = await query<{ id: string }>("SELECT id FROM videos WHERE show_id = $1", [show.id]);
    const had = new Set(before.rows.map((r) => r.id));
    const added = all.filter((id) => !had.has(id));

    await transaction(async (c) => {
      await c.query(
        "UPDATE videos SET show_id = NULL, season_id = NULL, episode_number = NULL WHERE show_id = $1 AND NOT (id = ANY($2::uuid[]))",
        [show.id, all]
      );
      for (const g of groups) {
        if (!g.videoIds.length) continue;
        await c.query(
          `UPDATE videos v SET show_id = $1, season_id = $2, episode_number = o.n
             FROM unnest($3::uuid[]) WITH ORDINALITY AS o(id, n)
            WHERE v.id = o.id`,
          [show.id, g.seasonId, g.videoIds]
        );
      }
      await c.query("UPDATE shows SET updated_at = NOW() WHERE id = $1", [show.id]);
    });
    void pushNewEpisodes(show.id, added);
    ok(res, await showTree(show.id, true));
  })
);

// POST /api/shows/studio/:showId/episodes { videoId, seasonNumber?, episodeNumber?, move? }
// Adds one episode and leaves the rest alone. The episode number defaults to
// the next one in its season; a number already used is refused.
studio.post(
  "/:showId/episodes",
  validateBody(
    z.object({
      videoId: z.string().uuid(),
      seasonNumber: z.number().int().min(1).max(999).optional(),
      episodeNumber: z.number().int().min(1).max(9999).optional(),
      move: z.boolean().optional(),
    }).strict()
  ),
  asyncHandler(async (req: AuthedRequest, res) => {
    const { show, access } = await showFor(req, req.params.showId);
    const b = req.body as { videoId: string; seasonNumber?: number; episodeNumber?: number; move?: boolean };
    if (access !== "staff" && !(await filterToChannelLibrary(show.channel_id, [b.videoId])).size) {
      throw forbidden("That video isn't in this channel's library");
    }
    const out = await transaction(async (c) => {
      // One change to a show at a time, so two episodes can't take one number.
      await c.query("SELECT id FROM shows WHERE id = $1 FOR UPDATE", [show.id]);
      const v = (await c.query<{ show_id: string | null; status: string }>(
        "SELECT show_id, status FROM videos WHERE id = $1 FOR UPDATE", [b.videoId])).rows[0];
      if (!v) throw notFound("Video not found");
      if (v.status === "rejected" || v.status === "failed") throw badRequest("That video was removed or didn't process", "VIDEO_REMOVED");
      if (v.show_id && v.show_id !== show.id && !b.move) throw badRequest("That video is already in another show", "IN_OTHER_SHOW");
      // Seasons are optional: use one when asked, or when the show already has them.
      const last = (await c.query<{ n: number | null }>("SELECT MAX(number) AS n FROM show_seasons WHERE show_id = $1", [show.id])).rows[0].n;
      const number = b.seasonNumber ?? last;
      const seasonId = number === null ? null : (await c.query<{ id: string }>(
        `INSERT INTO show_seasons (show_id, number) VALUES ($1, $2)
         ON CONFLICT (show_id, number) DO UPDATE SET number = EXCLUDED.number RETURNING id`, [show.id, number])).rows[0].id;
      const others = `FROM videos WHERE show_id = $1 AND season_id IS NOT DISTINCT FROM $2::uuid AND id <> $3 AND status NOT IN ('rejected', 'failed')`;
      let episode = b.episodeNumber;
      if (episode) {
        const taken = await c.query<{ title: string }>(`SELECT title ${others} AND episode_number = $4 LIMIT 1`, [show.id, seasonId, b.videoId, episode]);
        if (taken.rows[0]) throw badRequest(`Episode ${episode} is already "${taken.rows[0].title}"`, "EPISODE_TAKEN");
      } else {
        episode = (await c.query<{ n: number }>(`SELECT COALESCE(MAX(episode_number), 0) + 1 AS n ${others}`, [show.id, seasonId, b.videoId])).rows[0].n;
      }
      await c.query(
        `UPDATE videos SET show_id = $2, season_id = $3, episode_number = $4, type = CASE WHEN type = 'youtube_embed' THEN type ELSE 'episode' END,
                channel_id = COALESCE(channel_id, $5), updated_at = NOW() WHERE id = $1`,
        [b.videoId, show.id, seasonId, episode, show.channel_id]
      );
      await c.query("UPDATE shows SET updated_at = NOW() WHERE id = $1", [show.id]);
      return { videoId: b.videoId, showId: show.id, seasonNumber: number, episodeNumber: episode, isNew: v.show_id !== show.id };
    });
    if (out.isNew) void pushNewEpisodes(show.id, [b.videoId]);
    ok(res, out, 201);
  })
);

router.use("/studio", studio);

// ── viewers ─────────────────────────────────────────────────────────────────

// Factory (Transit TV) shows are listed only when sent to Influence TV On Demand.
const PUBLIC_SHOW = `s.status = 'published' AND EXISTS (
  SELECT 1 FROM channels c WHERE c.id = s.channel_id AND ${publicChannel("c")}) AND ${factoryShowAllowed("influence_tv")}`;

// GET /api/shows?channel=<slug>&limit= — published shows with something to watch.
router.get(
  "/",
  asyncHandler(async (req, res) => {
    const channel = typeof req.query.channel === "string" ? req.query.channel : null;
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 40));
    const { rows } = await query(
      `SELECT ${SHOW_COLUMNS}, c.name AS channel_name, c.slug AS channel_slug,
              COALESCE(s.poster_url, s.banner_url,
                (SELECT v.thumbnail_url FROM videos v WHERE v.show_id = s.id AND ${PLAYABLE}
                  ORDER BY v.episode_number NULLS LAST, v.created_at LIMIT 1)) AS image_url,
              (SELECT COUNT(*)::int FROM videos v WHERE v.show_id = s.id AND ${PLAYABLE}) AS episode_count
         FROM shows s JOIN channels c ON c.id = s.channel_id
        WHERE ${PUBLIC_SHOW} AND ($1::text IS NULL OR c.slug = $1)
          AND EXISTS (SELECT 1 FROM videos v WHERE v.show_id = s.id AND ${PLAYABLE})
        ORDER BY s.updated_at DESC LIMIT $2`,
      [channel, limit]
    );
    ok(res, rows);
  })
);

// GET /api/shows/:slug — the show page: seasons and their episodes.
router.get(
  "/:slug",
  optionalAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const { rows } = await query(
      `SELECT ${SHOW_COLUMNS}, c.name AS channel_name, c.slug AS channel_slug, c.artwork_url AS channel_artwork_url
         FROM shows s JOIN channels c ON c.id = s.channel_id
        WHERE s.slug = $1 AND ${PUBLIC_SHOW}`,
      [req.params.slug]
    );
    if (!rows[0]) throw notFound("Show not found");
    const tree = await showTree(rows[0].id, false);
    // Transit TV episodes past the free ones keep their art but not their stream.
    const uid = req.user?.id ?? null;
    const seasons = await Promise.all(tree.seasons.map(async (s) => ({ ...s, episodes: await hideLocked(uid, s.episodes) })));
    tree.seasons = seasons;
    tree.episodes = await hideLocked(uid, tree.episodes);
    ok(res, {
      ...rows[0],
      ...tree,
      // Seasons with nothing to watch yet are left off.
      seasons: tree.seasons.filter((s) => s.episodes.length),
    });
  })
);

export default router;
