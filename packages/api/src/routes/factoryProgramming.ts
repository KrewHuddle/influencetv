/**
 * Media Factory Phase 3 API: programming collections, programming clocks,
 * dayparts, publishing approved episodes as videos, and generating Transit TV
 * schedules into the existing `schedule` table. Mounted at /api/factory.
 *
 * Roles: programming_director manages collections, clocks, dayparts and
 * schedules; production_manager or programming_director publishes episodes and
 * files series into collections; anyone with factory access can read.
 * Publishing and scheduling both re-check the source's rights.
 */
import { Router, type Response, type Router as ExpressRouter } from "express";
import type { PoolClient } from "pg";
import { z } from "zod";
import { query, transaction } from "../config/database";
import { authenticate } from "../middleware/auth";
import { AppError, badRequest, notFound } from "../middleware/errorHandler";
import { getIo, rooms } from "../sockets";
import { asyncHandler } from "../utils/asyncHandler";
import { ok } from "../utils/response";
import { validateBody } from "../utils/validate";
import { factoryAudit, requireFactoryAccess, requireFactoryRole, type FactoryRequest } from "../services/factory/roles";
import { NotPublishableError, assertPublishable } from "../services/factory/copyright";
import { PublishError, RATINGS, TRANSIT_PLATFORM, publishEpisode } from "../services/factory/publish";
import {
  FACTORY_DESTINATIONS, TRANSIT_CATEGORIES, TRANSIT_CATEGORY_MESSAGE, TRANSIT_CATEGORY_REQUIRED,
  DestinationError, effectiveDestinations, needsTransitCategory, resolveDestinations, showStateFor,
} from "../services/factory/distribution";
import {
  MAX_WINDOW_DAYS, generateSchedule, isTimeZone, segmentsSchema,
  type Candidate, type ClipRef, type CollectionRules, type GenerateResult, type ProgrammingBlock, type ProgrammingClock,
} from "../services/factory/programming";

const router: ExpressRouter = Router();
router.use(authenticate, requireFactoryAccess);

const uuid = z.string().uuid();
const conflict = (message: string, code: string, extra?: Record<string, unknown>) => new AppError(409, message, code, extra);
const unprocessable = (message: string, code: string, extra?: Record<string, unknown>) => new AppError(422, message, code, extra);
const DIRECTOR = "programming_director" as const;
const PUBLISHERS = ["production_manager", "programming_director"] as const;
const DEFAULT_TERRITORY = (process.env.FACTORY_DEFAULT_TERRITORY ?? "US").toUpperCase();
const PREVIEW_ITEM_LIMIT = 3000;

function idParam(req: FactoryRequest): string {
  const id = req.params.id;
  if (!uuid.safeParse(id).success) throw badRequest("Invalid id");
  return id;
}

/** UPDATE … SET only the given, whitelisted columns. */
async function patchRow(c: PoolClient | null, table: string, id: string, body: Record<string, unknown>, cols: string[]): Promise<Record<string, unknown> | null> {
  const keys = Object.keys(body).filter((k) => cols.includes(k) && body[k] !== undefined);
  if (!keys.length) throw badRequest("Nothing to change");
  const values = keys.map((k) => (k === "segments" ? JSON.stringify(body[k]) : body[k]));
  const sql = `UPDATE ${table} SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(", ")}, updated_at = NOW() WHERE id = $1 RETURNING *`;
  const r = c ? await c.query(sql, [id, ...values]) : await query(sql, [id, ...values]);
  return r.rows[0] ?? null;
}

function emitScheduleUpdated(channelId: string): void {
  try {
    getIo().to(rooms.channel(channelId)).emit("schedule-updated", { channelId });
  } catch {
    /* sockets are optional (workers, tests) */
  }
}

function pgError(err: unknown): never {
  const e = err as { code?: string; constraint?: string; detail?: string };
  if (e.code === "23505") throw conflict("That name or slug is already used", "DUPLICATE");
  if (e.code === "23503") throw conflict("It is still in use", "IN_USE");
  if (e.code === "23514") throw badRequest(`Invalid value (${e.constraint ?? "check"})`);
  throw err;
}

// ───────────────────────── collections ─────────────────────────
// Micro-series air only in the Transit TV app: a collection may name that
// destination and nothing else (DB CHECK in migration 051 agrees).
const factoryDestinations = z.array(z.enum(FACTORY_DESTINATIONS)).min(1).max(FACTORY_DESTINATIONS.length);
export const collectionSchema = z.object({
  name: z.string().trim().min(2).max(120),
  slug: z.string().trim().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).max(120),
  description: z.string().trim().max(4000).nullable().optional(),
  logo_url: z.string().url().max(1000).nullable().optional(),
  artwork_url: z.string().url().max(1000).nullable().optional(),
  branding_template_id: uuid.nullable().optional(),
  default_runtime_seconds: z.number().int().min(30).max(1800).optional(),
  max_rating: z.enum(RATINGS).optional(),
  ads_allowed: z.boolean().optional(),
  max_ad_seconds: z.number().int().min(0).max(300).optional(),
  destinations: factoryDestinations.optional(),
  transit_category: z.enum(TRANSIT_CATEGORIES).nullable().optional(),
  channel_id: uuid.nullable().optional(),
  status: z.enum(["active", "archived"]).optional(),
});
const COLLECTION_COLS = Object.keys(collectionSchema.shape);

/**
 * A collection going to the Transit TV app must have a Transit category, or
 * its shows are published yet never listed. `current` is the stored row for a
 * PATCH; a create has none. Exported for tests.
 */
export function assertTransitCategory(
  body: { destinations?: readonly string[]; transit_category?: string | null },
  current?: { destinations: readonly string[]; transit_category: string | null } | null,
): void {
  const destinations = body.destinations ?? current?.destinations ?? [...FACTORY_DESTINATIONS];
  const category = body.transit_category === undefined ? current?.transit_category ?? null : body.transit_category;
  if (needsTransitCategory(destinations) && !category) throw unprocessable(TRANSIT_CATEGORY_MESSAGE, TRANSIT_CATEGORY_REQUIRED);
}

router.get("/collections", asyncHandler(async (_req, res) => {
  const { rows } = await query(
    `SELECT pc.*, bt.name AS branding_name, ch.name AS channel_name,
            (SELECT COUNT(*)::int FROM micro_series s WHERE s.collection_id = pc.id) AS series_count,
            (SELECT COUNT(*)::int FROM micro_series s JOIN micro_episodes e ON e.series_id = s.id
               JOIN videos v ON v.factory_episode_id = e.id
              WHERE s.collection_id = pc.id AND s.status <> 'archived' AND v.status = 'ready') AS published_episodes
       FROM programming_collections pc
       LEFT JOIN branding_templates bt ON bt.id = pc.branding_template_id
       LEFT JOIN channels ch ON ch.id = pc.channel_id
      ORDER BY pc.status, pc.name`
  );
  ok(res, rows);
}));

router.post("/collections", requireFactoryRole(DIRECTOR), validateBody(collectionSchema), asyncHandler(async (req: FactoryRequest, res: Response) => {
  const body = req.body as z.infer<typeof collectionSchema> & Record<string, unknown>;
  assertTransitCategory(body);
  const cols = COLLECTION_COLS.filter((k) => body[k] !== undefined);
  try {
    const { rows } = await query(
      `INSERT INTO programming_collections (${[...cols, "created_by"].join(",")})
       VALUES (${[...cols, "created_by"].map((_, i) => `$${i + 1}`).join(",")}) RETURNING *`,
      [...cols.map((k) => body[k]), req.user!.id]
    );
    await factoryAudit(req, "collection.create", "programming_collection", rows[0].id, body);
    ok(res, rows[0], 201);
  } catch (err) { pgError(err); }
}));

router.patch("/collections/:id", requireFactoryRole(DIRECTOR), validateBody(collectionSchema.partial()), asyncHandler(async (req: FactoryRequest, res: Response) => {
  const id = idParam(req);
  const current = await query<{ destinations: string[]; transit_category: string | null }>(
    `SELECT destinations, transit_category FROM programming_collections WHERE id = $1`, [id]
  );
  if (!current.rows[0]) throw notFound("Collection not found");
  assertTransitCategory(req.body as z.infer<typeof collectionSchema>, current.rows[0]);
  try {
    const row = await patchRow(null, "programming_collections", id, req.body, COLLECTION_COLS);
    if (!row) throw notFound("Collection not found");
    await factoryAudit(req, "collection.update", "programming_collection", id, req.body);
    ok(res, row);
  } catch (err) { if (err instanceof AppError) throw err; pgError(err); }
}));

// File a series into a collection (or take it out).
router.put("/series/:id/collection", requireFactoryRole(...PUBLISHERS), validateBody(z.object({ collectionId: uuid.nullable() })),
  asyncHandler(async (req: FactoryRequest, res: Response) => {
    const id = idParam(req);
    const { collectionId } = req.body as { collectionId: string | null };
    if (collectionId) {
      const c = await query<{ status: string }>(`SELECT status FROM programming_collections WHERE id = $1`, [collectionId]);
      if (!c.rows[0]) throw notFound("Collection not found");
      if (c.rows[0].status !== "active") throw unprocessable("That collection is archived", "COLLECTION_ARCHIVED");
    }
    const { rows } = await query(
      `UPDATE micro_series SET collection_id = $2, updated_at = NOW() WHERE id = $1 RETURNING id, collection_id`, [id, collectionId]
    );
    if (!rows[0]) throw notFound("Series not found");
    await factoryAudit(req, "series.collection", "micro_series", id, { collectionId });
    ok(res, rows[0]);
  }));

// ───────────────────────── programming clocks ─────────────────────────
const clockSchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(2000).nullable().optional(),
  provider: z.string().trim().max(120).nullable().optional(),
  segments: segmentsSchema,
  ident_video_id: uuid.nullable().optional(),
  transition_video_id: uuid.nullable().optional(),
  is_default: z.boolean().optional(),
});
const CLOCK_COLS = Object.keys(clockSchema.shape);

async function assertClipVideos(body: Record<string, unknown>): Promise<void> {
  for (const k of ["ident_video_id", "transition_video_id"]) {
    const id = body[k];
    if (!id) continue;
    const { rows } = await query<{ status: string; duration_seconds: number | null; mezz: boolean }>(
      `SELECT status, duration_seconds, s3_mezzanine_key IS NOT NULL AS mezz FROM videos WHERE id = $1`, [id]
    );
    const v = rows[0];
    if (!v) throw unprocessable(`The ${k === "ident_video_id" ? "ident" : "transition"} video does not exist`, "VIDEO_NOT_FOUND");
    if (v.status !== "ready" || !v.mezz || !(Number(v.duration_seconds) > 0)) {
      throw unprocessable(`The ${k === "ident_video_id" ? "ident" : "transition"} video is not ready for playout`, "VIDEO_NOT_READY");
    }
  }
}

router.get("/clocks", asyncHandler(async (_req, res) => {
  const { rows } = await query(
    `SELECT k.*, iv.title AS ident_title, iv.duration_seconds AS ident_seconds,
            tv.title AS transition_title, tv.duration_seconds AS transition_seconds,
            (SELECT COUNT(*)::int FROM programming_blocks b WHERE b.clock_id = k.id) AS block_count
       FROM programming_clocks k
       LEFT JOIN videos iv ON iv.id = k.ident_video_id
       LEFT JOIN videos tv ON tv.id = k.transition_video_id
      ORDER BY k.is_default DESC, k.name`
  );
  ok(res, rows);
}));

router.post("/clocks", requireFactoryRole(DIRECTOR), validateBody(clockSchema), asyncHandler(async (req: FactoryRequest, res: Response) => {
  const body = req.body as Record<string, unknown>;
  await assertClipVideos(body);
  try {
    const row = await transaction(async (c) => {
      if (body.is_default === true) await c.query(`UPDATE programming_clocks SET is_default = false WHERE is_default`);
      const cols = CLOCK_COLS.filter((k) => body[k] !== undefined);
      const { rows } = await c.query(
        `INSERT INTO programming_clocks (${[...cols, "created_by"].join(",")})
         VALUES (${[...cols, "created_by"].map((_, i) => `$${i + 1}`).join(",")}) RETURNING *`,
        [...cols.map((k) => (k === "segments" ? JSON.stringify(body[k]) : body[k])), req.user!.id]
      );
      return rows[0];
    });
    await factoryAudit(req, "clock.create", "programming_clock", row.id, body);
    ok(res, row, 201);
  } catch (err) { pgError(err); }
}));

router.patch("/clocks/:id", requireFactoryRole(DIRECTOR), validateBody(clockSchema.partial()), asyncHandler(async (req: FactoryRequest, res: Response) => {
  const id = idParam(req);
  const body = req.body as Record<string, unknown>;
  await assertClipVideos(body);
  try {
    const row = await transaction(async (c) => {
      if (body.is_default === true) await c.query(`UPDATE programming_clocks SET is_default = false WHERE is_default AND id <> $1`, [id]);
      return patchRow(c, "programming_clocks", id, body, CLOCK_COLS);
    });
    if (!row) throw notFound("Clock not found");
    await factoryAudit(req, "clock.update", "programming_clock", id, body);
    ok(res, row);
  } catch (err) { if (err instanceof AppError) throw err; pgError(err); }
}));

router.delete("/clocks/:id", requireFactoryRole(DIRECTOR), asyncHandler(async (req: FactoryRequest, res: Response) => {
  const id = idParam(req);
  try {
    const r = await query(`DELETE FROM programming_clocks WHERE id = $1 AND NOT is_default`, [id]);
    if (!r.rowCount) throw unprocessable("Clock not found, or it is the default clock", "NOT_DELETABLE");
    await factoryAudit(req, "clock.delete", "programming_clock", id);
    ok(res, { deleted: true });
  } catch (err) {
    if ((err as { code?: string }).code === "23503") throw conflict("A daypart still uses this clock", "IN_USE");
    throw err;
  }
}));

// ───────────────────────── linear channels and dayparts ─────────────────────────
router.get("/programming/channels", asyncHandler(async (_req, res) => {
  const { rows } = await query(
    `SELECT c.id, c.name, c.slug, c.status, c.timezone, c.hls_output_url,
            (SELECT COUNT(*)::int FROM programming_blocks b WHERE b.channel_id = c.id AND b.active) AS blocks,
            (SELECT MAX(s.end_time) FROM schedule s WHERE s.channel_id = c.id AND s.factory_run_id IS NOT NULL) AS scheduled_until
       FROM channels c
      WHERE c.mode = 'live' AND c.suspended_at IS NULL
      ORDER BY c.is_network DESC NULLS LAST, c.name`
  );
  ok(res, rows);
}));

router.patch("/programming/channels/:id", requireFactoryRole(DIRECTOR), validateBody(z.object({ timezone: z.string().max(64) })),
  asyncHandler(async (req: FactoryRequest, res: Response) => {
    const id = idParam(req);
    const { timezone } = req.body as { timezone: string };
    if (!isTimeZone(timezone)) throw badRequest("Unknown time zone");
    const { rows } = await query(`UPDATE channels SET timezone = $2, updated_at = NOW() WHERE id = $1 AND mode = 'live' RETURNING id, timezone`, [id, timezone]);
    if (!rows[0]) throw notFound("Linear channel not found");
    await factoryAudit(req, "channel.timezone", "channel", id, { timezone });
    ok(res, rows[0]);
  }));

const timeStr = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, "Use HH:MM");
const blockSchema = z.object({
  channel_id: uuid,
  name: z.string().trim().min(1).max(120),
  clock_id: uuid,
  collection_ids: z.array(uuid).min(1).max(20),
  days_of_week: z.array(z.number().int().min(0).max(6)).min(1).max(7),
  start_time: timeStr,
  end_time: timeStr,
  priority: z.number().int().min(-100).max(100).optional(),
  min_repeat_hours: z.number().int().min(0).max(720).optional(),
  active: z.boolean().optional(),
});
const BLOCK_COLS = Object.keys(blockSchema.shape);

async function assertBlockRefs(body: Record<string, unknown>): Promise<void> {
  if (body.channel_id) {
    const c = await query(`SELECT 1 FROM channels WHERE id = $1 AND mode = 'live'`, [body.channel_id]);
    if (!c.rowCount) throw unprocessable("Pick a linear channel", "NOT_LINEAR");
  }
  if (Array.isArray(body.collection_ids)) {
    const ids = [...new Set(body.collection_ids as string[])];
    const c = await query<{ n: number }>(`SELECT COUNT(*)::int n FROM programming_collections WHERE id = ANY($1) AND status = 'active'`, [ids]);
    if (c.rows[0].n !== ids.length) throw unprocessable("Every collection must exist and be active", "BAD_COLLECTION");
    body.collection_ids = ids;
  }
  if (Array.isArray(body.days_of_week)) body.days_of_week = [...new Set(body.days_of_week as number[])].sort();
}

router.get("/blocks", asyncHandler(async (req, res) => {
  const channelId = typeof req.query.channelId === "string" && uuid.safeParse(req.query.channelId).success ? req.query.channelId : null;
  const { rows } = await query(
    `SELECT b.*, k.name AS clock_name, ch.name AS channel_name,
            (SELECT array_agg(pc.name ORDER BY array_position(b.collection_ids, pc.id))
               FROM programming_collections pc WHERE pc.id = ANY(b.collection_ids)) AS collection_names
       FROM programming_blocks b
       JOIN programming_clocks k ON k.id = b.clock_id
       JOIN channels ch ON ch.id = b.channel_id
      WHERE ($1::uuid IS NULL OR b.channel_id = $1)
      ORDER BY ch.name, b.priority DESC, b.start_time`,
    [channelId]
  );
  ok(res, rows);
}));

router.post("/blocks", requireFactoryRole(DIRECTOR), validateBody(blockSchema), asyncHandler(async (req: FactoryRequest, res: Response) => {
  const body = req.body as Record<string, unknown>;
  await assertBlockRefs(body);
  const cols = BLOCK_COLS.filter((k) => body[k] !== undefined);
  try {
    const { rows } = await query(
      `INSERT INTO programming_blocks (${[...cols, "created_by"].join(",")})
       VALUES (${[...cols, "created_by"].map((_, i) => `$${i + 1}`).join(",")}) RETURNING *`,
      [...cols.map((k) => body[k]), req.user!.id]
    );
    await factoryAudit(req, "block.create", "programming_block", rows[0].id, body);
    ok(res, rows[0], 201);
  } catch (err) { pgError(err); }
}));

router.patch("/blocks/:id", requireFactoryRole(DIRECTOR), validateBody(blockSchema.partial()), asyncHandler(async (req: FactoryRequest, res: Response) => {
  const id = idParam(req);
  const body = req.body as Record<string, unknown>;
  await assertBlockRefs(body);
  try {
    const row = await patchRow(null, "programming_blocks", id, body, BLOCK_COLS);
    if (!row) throw notFound("Daypart not found");
    await factoryAudit(req, "block.update", "programming_block", id, body);
    ok(res, row);
  } catch (err) { if (err instanceof AppError) throw err; pgError(err); }
}));

router.delete("/blocks/:id", requireFactoryRole(DIRECTOR), asyncHandler(async (req: FactoryRequest, res: Response) => {
  const id = idParam(req);
  const r = await query(`DELETE FROM programming_blocks WHERE id = $1`, [id]);
  if (!r.rowCount) throw notFound("Daypart not found");
  await factoryAudit(req, "block.delete", "programming_block", id);
  ok(res, { deleted: true });
}));

// ───────────────────────── publishing ─────────────────────────
const publishSchema = z.object({
  rating: z.enum(RATINGS).optional(),
  territory: z.string().trim().regex(/^[A-Za-z]{2}$/).optional(),
  // Where the series airs; within its collection's destinations. Remembered on
  // the series. Left out: the series' earlier choice, else the collection's.
  destinations: factoryDestinations.optional(),
});

function rethrowPublish(err: unknown): never {
  if (err instanceof PublishError) throw new AppError(err.status, err.message, err.code, err.extra);
  throw err;
}

router.post("/episodes/:id/publish", requireFactoryRole(...PUBLISHERS), validateBody(publishSchema),
  asyncHandler(async (req: FactoryRequest, res: Response) => {
    const id = idParam(req);
    const { rating, territory, destinations } = req.body as z.infer<typeof publishSchema>;
    try {
      const r = await publishEpisode(id, req.user!.id, { rating, territory: (territory ?? DEFAULT_TERRITORY).toUpperCase(), destinations });
      if (r.created) await factoryAudit(req, "episode.publish", "micro_episode", id, { videoId: r.videoId, rating, territory, destinations: r.destinations });
      ok(res, r, r.created ? 202 : 200);
    } catch (err) { rethrowPublish(err); }
  }));

router.post("/series/:id/publish", requireFactoryRole(...PUBLISHERS), validateBody(publishSchema),
  asyncHandler(async (req: FactoryRequest, res: Response) => {
    const id = idParam(req);
    const { rating, territory, destinations } = req.body as z.infer<typeof publishSchema>;
    const { rows } = await query<{ id: string; episode_number: number }>(
      `SELECT e.id, e.episode_number FROM micro_episodes e
        WHERE e.series_id = $1 AND e.status = 'approved'
          AND NOT EXISTS (SELECT 1 FROM videos v WHERE v.factory_episode_id = e.id AND v.status IN ('uploading','processing','ready'))
        ORDER BY e.episode_number`,
      [id]
    );
    const results: Array<{ episodeId: string; episodeNumber: number; videoId?: string; error?: { code: string; message: string } }> = [];
    for (const e of rows) {
      try {
        const r = await publishEpisode(e.id, req.user!.id, { rating, territory: (territory ?? DEFAULT_TERRITORY).toUpperCase(), destinations });
        if (r.created) await factoryAudit(req, "episode.publish", "micro_episode", e.id, { videoId: r.videoId, rating, territory, destinations: r.destinations });
        results.push({ episodeId: e.id, episodeNumber: e.episode_number, videoId: r.videoId });
      } catch (err) {
        if (!(err instanceof PublishError)) throw err;
        results.push({ episodeId: e.id, episodeNumber: e.episode_number, error: { code: err.code, message: err.message } });
        // A gate on the whole series fails every episode the same way: stop.
        if (["RIGHTS_BLOCKED", "NO_COLLECTION", "COLLECTION_ARCHIVED", "PUBLISH_UNAVAILABLE", "NO_CHANNEL", "RATING_ABOVE_COLLECTION", "NO_DESTINATION", "DESTINATION_NOT_ALLOWED", TRANSIT_CATEGORY_REQUIRED].includes(err.code)) break;
      }
    }
    ok(res, { requested: rows.length, published: results.filter((r) => r.videoId).length, results });
  }));

router.get("/series/:id/publication", asyncHandler(async (req: FactoryRequest, res: Response) => {
  const id = idParam(req);
  const s = await query(
    `SELECT s.id, s.title, s.collection_id, s.show_id, pc.name AS collection_name, pc.destinations AS collection_destinations,
            s.destinations AS chosen_destinations, ${effectiveDestinations("s", "pc")} AS destinations, pc.max_rating,
            sh.status AS show_status, sh.transit_category
       FROM micro_series s
       LEFT JOIN programming_collections pc ON pc.id = s.collection_id
       LEFT JOIN shows sh ON sh.id = s.show_id
      WHERE s.id = $1`, [id]
  );
  if (!s.rows[0]) throw notFound("Series not found");
  const { rows } = await query(
    `SELECT e.id, e.episode_number, e.title, e.status, v.id AS video_id, v.status AS video_status, v.rating,
            v.duration_seconds, v.hls_url, v.rejection_reason, v.published_at
       FROM micro_episodes e LEFT JOIN videos v ON v.factory_episode_id = e.id
      WHERE e.series_id = $1 ORDER BY e.episode_number`, [id]
  );
  ok(res, { series: s.rows[0], episodes: rows });
}));

// PUT /api/factory/series/:id/destinations { destinations } — where the series
// airs, within its collection's list; takes effect at once for a published show.
const destinationsSchema = z.object({ destinations: factoryDestinations });
router.put("/series/:id/destinations", requireFactoryRole(...PUBLISHERS), validateBody(destinationsSchema),
  asyncHandler(async (req: FactoryRequest, res: Response) => {
    const id = idParam(req);
    const { destinations: chosen } = req.body as z.infer<typeof destinationsSchema>;
    const s = await query<{ id: string; show_id: string | null; collection_id: string | null; destinations: string[] | null; transit_category: string | null }>(
      `SELECT s.id, s.show_id, s.collection_id, pc.destinations, pc.transit_category
         FROM micro_series s LEFT JOIN programming_collections pc ON pc.id = s.collection_id WHERE s.id = $1`, [id]
    );
    if (!s.rows[0]) throw notFound("Series not found");
    if (!s.rows[0].collection_id) throw unprocessable("Put the series in a programming collection first", "NO_COLLECTION");
    let destinations: string[];
    try {
      destinations = resolveDestinations(chosen, s.rows[0].destinations);
    } catch (err) {
      if (err instanceof DestinationError) throw new AppError(422, err.message, err.code, err.extra);
      throw err;
    }
    if (needsTransitCategory(destinations) && !s.rows[0].transit_category) {
      throw unprocessable(TRANSIT_CATEGORY_MESSAGE, TRANSIT_CATEGORY_REQUIRED, { collectionId: s.rows[0].collection_id });
    }
    await query(`UPDATE micro_series SET destinations = $2, updated_at = NOW() WHERE id = $1`, [id, destinations]);
    if (s.rows[0].show_id) {
      const st = showStateFor(destinations, s.rows[0].transit_category);
      await query(`UPDATE shows SET status = $2, transit_category = $3, updated_at = NOW() WHERE id = $1`, [s.rows[0].show_id, st.status, st.transit_category]);
    }
    await factoryAudit(req, "series.destinations", "micro_series", id, { destinations });
    ok(res, { id, destinations });
  }));

// ───────────────────────── schedule generation ─────────────────────────
const generateSchema = z.object({
  channelId: uuid,
  from: z.string().datetime({ offset: true }),
  to: z.string().datetime({ offset: true }),
  dryRun: z.boolean().optional(),
  territory: z.string().trim().regex(/^[A-Za-z]{2}$/).optional(),
});

interface LoadedInputs {
  timezone: string;
  blocks: ProgrammingBlock[];
  clocks: Map<string, ProgrammingClock>;
  collections: Map<string, CollectionRules>;
  candidates: Map<string, Candidate[]>;
  excluded: string[];
}

/** Loads a channel's dayparts, clocks, collections and candidate episodes. Exported for tests. */
export async function loadInputs(c: PoolClient, channelId: string, territory: string): Promise<LoadedInputs> {
  const ch = await c.query<{ timezone: string }>(`SELECT timezone FROM channels WHERE id = $1 AND mode = 'live'`, [channelId]);
  if (!ch.rows[0]) throw unprocessable("Pick a linear channel", "NOT_LINEAR");

  const b = await c.query<{
    id: string; name: string; clock_id: string; collection_ids: string[]; days_of_week: number[];
    start_time: string; end_time: string; priority: number; min_repeat_hours: number;
  }>(`SELECT * FROM programming_blocks WHERE channel_id = $1 AND active ORDER BY priority DESC, created_at`, [channelId]);
  if (!b.rows.length) throw unprocessable("This channel has no dayparts yet", "NO_BLOCKS");
  const blocks: ProgrammingBlock[] = b.rows.map((r) => ({
    id: r.id, name: r.name, clockId: r.clock_id, collectionIds: r.collection_ids, daysOfWeek: r.days_of_week.map(Number),
    startTime: r.start_time, endTime: r.end_time, priority: r.priority, minRepeatHours: r.min_repeat_hours,
  }));

  const clockIds = [...new Set(blocks.map((x) => x.clockId))];
  const k = await c.query<{
    id: string; name: string; segments: ProgrammingClock["segments"];
    iv_id: string | null; iv_title: string | null; iv_secs: number | null; iv_ok: boolean;
    tv_id: string | null; tv_title: string | null; tv_secs: number | null; tv_ok: boolean;
  }>(
    `SELECT k.id, k.name, k.segments,
            iv.id AS iv_id, iv.title AS iv_title, iv.duration_seconds AS iv_secs,
            (iv.status = 'ready' AND iv.s3_mezzanine_key IS NOT NULL) AS iv_ok,
            tv.id AS tv_id, tv.title AS tv_title, tv.duration_seconds AS tv_secs,
            (tv.status = 'ready' AND tv.s3_mezzanine_key IS NOT NULL) AS tv_ok
       FROM programming_clocks k
       LEFT JOIN videos iv ON iv.id = k.ident_video_id
       LEFT JOIN videos tv ON tv.id = k.transition_video_id
      WHERE k.id = ANY($1)`, [clockIds]
  );
  const clip = (id: string | null, title: string | null, secs: number | null, okay: boolean): ClipRef | null =>
    id && okay && Number(secs) > 0 ? { videoId: id, title: title ?? "Network ID", durationSeconds: Math.round(Number(secs)) } : null;
  const clocks = new Map<string, ProgrammingClock>(k.rows.map((r) => [r.id, {
    id: r.id, name: r.name, segments: r.segments,
    ident: clip(r.iv_id, r.iv_title, r.iv_secs, r.iv_ok), transition: clip(r.tv_id, r.tv_title, r.tv_secs, r.tv_ok),
  }]));

  const collectionIds = [...new Set(blocks.flatMap((x) => x.collectionIds))];
  const col = await c.query<{ id: string; name: string; ads_allowed: boolean; max_ad_seconds: number }>(
    `SELECT id, name, ads_allowed, max_ad_seconds FROM programming_collections
      WHERE id = ANY($1) AND status = 'active' AND 'linear' = ANY(destinations)`, [collectionIds]
  );
  const collections = new Map<string, CollectionRules>(col.rows.map((r) => [r.id, { id: r.id, name: r.name, adsAllowed: r.ads_allowed, maxAdSeconds: r.max_ad_seconds }]));

  // Published, playable episodes of live series, in series order. An archived
  // series leaves the rotation at once, even though its videos stay published;
  // draft / in_production series stay eligible, since publishing already
  // required every episode to be approved. Rights are checked again here:
  // permissions can expire after an episode was published.
  const ep = await c.query<{
    video_id: string; episode_id: string; series_id: string; series_title: string; title: string;
    duration_seconds: number; collection_id: string; asset_id: string;
  }>(
    `SELECT v.id AS video_id, e.id AS episode_id, s.id AS series_id, s.title AS series_title, v.title,
            v.duration_seconds, s.collection_id, s.asset_id
       FROM micro_series s
       JOIN programming_collections pc ON pc.id = s.collection_id
       JOIN micro_episodes e ON e.series_id = s.id AND e.status = 'approved'
       JOIN videos v ON v.factory_episode_id = e.id
      WHERE s.collection_id = ANY($1)
        AND s.status <> 'archived'
        AND 'linear' = ANY(${effectiveDestinations("s", "pc")})
        AND v.status = 'ready' AND v.s3_mezzanine_key IS NOT NULL AND v.duration_seconds > 0
        AND v.rating <= pc.max_rating
      ORDER BY s.collection_id, s.created_at, s.id, e.episode_number`,
    [[...collections.keys()]]
  );
  const excluded: string[] = [];
  const rightsOk = new Map<string, boolean>();
  for (const assetId of new Set(ep.rows.map((r) => r.asset_id))) {
    try {
      await assertPublishable(assetId, { territory, platform: TRANSIT_PLATFORM });
      rightsOk.set(assetId, true);
    } catch (err) {
      if (!(err instanceof NotPublishableError)) throw err;
      rightsOk.set(assetId, false);
      const title = ep.rows.find((r) => r.asset_id === assetId)?.series_title ?? assetId;
      excluded.push(`"${title}" left out: ${err.reasons.join("; ")}`);
    }
  }
  const candidates = new Map<string, Candidate[]>();
  for (const r of ep.rows) {
    if (!rightsOk.get(r.asset_id)) continue;
    const list = candidates.get(r.collection_id) ?? [];
    list.push({ videoId: r.video_id, episodeId: r.episode_id, seriesId: r.series_id, seriesTitle: r.series_title, title: r.title, durationSeconds: Math.round(Number(r.duration_seconds)) });
    candidates.set(r.collection_id, list);
  }
  for (const [id, rules] of collections) if (!candidates.get(id)?.length) excluded.push(`"${rules.name}" has no published, playable episodes yet.`);
  return { timezone: ch.rows[0].timezone, blocks, clocks, collections, candidates, excluded };
}

/** Times on the channel already taken, ignoring generated rows this run would replace. */
async function busyAndHistory(c: PoolClient, channelId: string, fromMs: number, toMs: number, replaceFromMs: number) {
  const busy = await c.query<{ start_time: Date; end_time: Date }>(
    `SELECT start_time, end_time FROM schedule
      WHERE channel_id = $1 AND end_time > $2 AND start_time < $3
        AND NOT (factory_run_id IS NOT NULL AND start_time >= $4)`,
    [channelId, new Date(fromMs), new Date(toMs), new Date(replaceFromMs)]
  );
  const hist = await c.query<{ video_id: string; last: Date }>(
    `SELECT video_id, MAX(start_time) AS last FROM schedule
      WHERE channel_id = $1 AND video_id IS NOT NULL AND start_time < $2 AND start_time > $2::timestamptz - INTERVAL '30 days'
      GROUP BY video_id`,
    [channelId, new Date(fromMs)]
  );
  return {
    busy: busy.rows.map((r) => ({ startMs: +new Date(r.start_time), endMs: +new Date(r.end_time) })),
    lastAired: new Map(hist.rows.map((r) => [r.video_id, +new Date(r.last)])),
  };
}

router.post("/schedule/generate", requireFactoryRole(DIRECTOR), validateBody(generateSchema),
  asyncHandler(async (req: FactoryRequest, res: Response) => {
    const body = req.body as z.infer<typeof generateSchema>;
    const territory = (body.territory ?? DEFAULT_TERRITORY).toUpperCase();
    const now = Date.now();
    // Nothing is written into the past: generation starts at the next whole minute.
    const fromMs = Math.max(Date.parse(body.from), Math.ceil(now / 60_000) * 60_000);
    const toMs = Date.parse(body.to);
    if (!(toMs > fromMs)) throw badRequest("The window must end in the future, after it starts");
    if (toMs - fromMs > MAX_WINDOW_DAYS * 86_400_000) throw badRequest(`Generate at most ${MAX_WINDOW_DAYS} days at a time`);

    const outcome = await transaction(async (c) => {
      // One generation per channel at a time.
      await c.query(`SELECT id FROM channels WHERE id = $1 FOR UPDATE`, [body.channelId]);
      const inputs = await loadInputs(c, body.channelId, territory);
      const { busy, lastAired } = await busyAndHistory(c, body.channelId, fromMs, toMs, fromMs);
      let result: GenerateResult;
      try {
        result = generateSchedule({ fromMs, toMs, timezone: inputs.timezone, blocks: inputs.blocks, clocks: inputs.clocks,
          collections: inputs.collections, candidates: inputs.candidates, busy, lastAired });
      } catch (err) {
        throw badRequest((err as Error).message);
      }
      const warnings = [...inputs.excluded, ...result.warnings];
      if (body.dryRun) return { dryRun: true as const, result, warnings, runId: null as string | null, replaced: 0 };

      // Replace what earlier runs placed in this window (not yet started); manual rows stay.
      const replaced = await c.query(
        `DELETE FROM schedule WHERE channel_id = $1 AND factory_run_id IS NOT NULL AND start_time >= $2 AND start_time < $3`,
        [body.channelId, new Date(fromMs), new Date(toMs)]
      );
      const run = await c.query<{ id: string }>(
        `INSERT INTO schedule_runs (channel_id, window_start, window_end, items, episodes, ad_breaks, program_seconds,
                                    ad_seconds, gap_seconds, warnings, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
        [body.channelId, new Date(fromMs), new Date(toMs), result.items.length, result.stats.episodes, result.stats.adBreaks,
          Math.round(result.stats.programSeconds), Math.round(result.stats.adSeconds), result.stats.gapSeconds,
          JSON.stringify(warnings), req.user!.id]
      );
      const runId = run.rows[0].id;
      // Insert in chunks; the schedule's no-overlap constraint is the final guard.
      for (let i = 0; i < result.items.length; i += 500) {
        const chunk = result.items.slice(i, i + 500);
        const values: unknown[] = [];
        const tuples = chunk.map((it, j) => {
          const o = j * 8;
          values.push(body.channelId, it.videoId, it.title.slice(0, 500), new Date(it.startMs), new Date(it.endMs), it.kind === "ad_break", runId, req.user!.id);
          return `($${o + 1},$${o + 2},$${o + 3},$${o + 4},$${o + 5},$${o + 6},$${o + 7},$${o + 8})`;
        });
        await c.query(
          `INSERT INTO schedule (channel_id, video_id, title, start_time, end_time, is_ad_break, factory_run_id, created_by)
           VALUES ${tuples.join(",")}`,
          values
        );
      }
      return { dryRun: false as const, result, warnings, runId, replaced: replaced.rowCount ?? 0 };
    });

    if (!outcome.dryRun) {
      emitScheduleUpdated(body.channelId);
      await factoryAudit(req, "schedule.generate", "schedule_run", outcome.runId, {
        channelId: body.channelId, from: new Date(fromMs), to: new Date(toMs), items: outcome.result.items.length, replaced: outcome.replaced,
      });
    }
    const items = outcome.result.items.slice(0, PREVIEW_ITEM_LIMIT).map((it) => ({
      kind: it.kind, segment: it.segment, title: it.title, videoId: it.videoId, episodeId: it.episodeId,
      collectionId: it.collectionId, blockId: it.blockId, start: new Date(it.startMs), end: new Date(it.endMs),
    }));
    ok(res, {
      dryRun: outcome.dryRun, runId: outcome.runId, replaced: outcome.replaced,
      window: { from: new Date(fromMs), to: new Date(toMs) },
      stats: outcome.result.stats, warnings: outcome.warnings,
      items, totalItems: outcome.result.items.length, truncated: outcome.result.items.length > PREVIEW_ITEM_LIMIT,
    }, outcome.dryRun ? 200 : 201);
  }));

router.get("/schedule/runs", asyncHandler(async (req, res) => {
  const channelId = typeof req.query.channelId === "string" && uuid.safeParse(req.query.channelId).success ? req.query.channelId : null;
  const { rows } = await query(
    `SELECT r.*, ch.name AS channel_name, u.display_name AS created_by_name,
            (SELECT COUNT(*)::int FROM schedule s WHERE s.factory_run_id = r.id) AS rows_remaining
       FROM schedule_runs r
       JOIN channels ch ON ch.id = r.channel_id
       LEFT JOIN users u ON u.id = r.created_by
      WHERE ($1::uuid IS NULL OR r.channel_id = $1)
      ORDER BY r.created_at DESC LIMIT 50`,
    [channelId]
  );
  ok(res, rows);
}));

// Take a run's rows off the air from now on (what already aired stays as history).
router.post("/schedule/runs/:id/undo", requireFactoryRole(DIRECTOR), asyncHandler(async (req: FactoryRequest, res: Response) => {
  const id = idParam(req);
  const out = await transaction(async (c) => {
    const run = await c.query<{ channel_id: string; status: string }>(`SELECT channel_id, status FROM schedule_runs WHERE id = $1 FOR UPDATE`, [id]);
    if (!run.rows[0]) throw notFound("Run not found");
    if (run.rows[0].status === "undone") throw conflict("This run was already undone", "ALREADY_UNDONE");
    const del = await c.query(`DELETE FROM schedule WHERE factory_run_id = $1 AND start_time > NOW()`, [id]);
    await c.query(`UPDATE schedule_runs SET status = 'undone', undone_at = NOW() WHERE id = $1`, [id]);
    return { channelId: run.rows[0].channel_id, removed: del.rowCount ?? 0 };
  });
  emitScheduleUpdated(out.channelId);
  await factoryAudit(req, "schedule.undo", "schedule_run", id, { removed: out.removed });
  ok(res, { removed: out.removed });
}));

// What a linear channel will air, with where each item came from.
router.get("/schedule/channel/:id", asyncHandler(async (req: FactoryRequest, res: Response) => {
  const id = idParam(req);
  const from = typeof req.query.from === "string" && !Number.isNaN(Date.parse(req.query.from)) ? new Date(req.query.from) : new Date();
  const to = typeof req.query.to === "string" && !Number.isNaN(Date.parse(req.query.to)) ? new Date(req.query.to) : new Date(+from + 86_400_000);
  if (+to - +from > 3 * 86_400_000 || +to <= +from) throw badRequest("Ask for up to three days at a time");
  const { rows } = await query(
    `SELECT s.id, s.title, s.start_time, s.end_time, s.is_ad_break, s.is_live, s.factory_run_id, s.video_id,
            v.status AS video_status, v.duration_seconds, e.id AS episode_id, e.episode_number,
            ms.title AS series_title, pc.name AS collection_name
       FROM schedule s
       LEFT JOIN videos v ON v.id = s.video_id
       LEFT JOIN micro_episodes e ON e.id = v.factory_episode_id
       LEFT JOIN micro_series ms ON ms.id = e.series_id
       LEFT JOIN programming_collections pc ON pc.id = ms.collection_id
      WHERE s.channel_id = $1 AND s.end_time > $2 AND s.start_time < $3
      ORDER BY s.start_time LIMIT 2000`,
    [id, from, to]
  );
  ok(res, rows);
}));

export default router;
