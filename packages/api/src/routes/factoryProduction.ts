/**
 * Media Factory Phase 2 API: analysis, episode plans, micro-series, EDLs, renders,
 * production review and branding. Mounted at /api/factory next to routes/factory.ts.
 *
 * Roles: video_editor / production_manager edit and render; production_manager
 * approves episodes and manages branding; anyone with factory access can read.
 * Rendering needs approved rights that allow derivative works; approving an
 * episode needs full publishability (assertPublishable).
 */
import { Router, type Response, type Router as ExpressRouter } from "express";
import { z } from "zod";
import { query, transaction } from "../config/database";
import { env } from "../config/env";
import { enqueueAnalysis, factoryRenderQueue } from "../config/queue";
import { authenticate } from "../middleware/auth";
import { AppError, badRequest, notFound } from "../middleware/errorHandler";
import { asyncHandler } from "../utils/asyncHandler";
import { ok } from "../utils/response";
import { validateBody } from "../utils/validate";
import { factoryAudit, requireFactoryAccess, requireFactoryRole, type FactoryRequest } from "../services/factory/roles";
import { productionBlockers } from "../services/factory/copyright";
import {
  approveAll, approveEpisode, approveSeriesIfComplete, conflict, createPlan, createSeriesFromPlan, defaultBranding, episodeContext,
  insertEdl, loadAnalysis, queueRender as queueRenderFor, renderAll, sourceDuration, unprocessable,
} from "../services/factory/production";
import { signedUrl, type StorageDriver } from "../services/factory/storage";
import { ffmpegCaps, whisperConfig, whisperUnavailableReason } from "../services/factory/analysis";
import { EdlError, clipsSchema } from "../services/factory/edl";
import { aiBudgetCents, aiConfig, aiSpendThisMonthCents } from "../services/factory/storyPlan";

const router: ExpressRouter = Router();
router.use(authenticate, requireFactoryAccess);

const uuid = z.string().uuid();
const apiBase = () => (process.env.API_PUBLIC_URL ?? `http://localhost:${env.PORT}`).replace(/\/+$/, "");
const EDITORS = ["video_editor", "production_manager"] as const;

async function preview(driver: StorageDriver | null, key: string | null): Promise<string | null> {
  if (!driver || !key) return null;
  return signedUrl(driver, key, apiBase()).catch(() => null);
}

// ───────────────────────── capabilities / summary ─────────────────────────
router.get("/production/capabilities", asyncHandler(async (_req, res) => {
  const [caps, whyNoWhisper, spent, budget] = await Promise.all([
    ffmpegCaps().catch(() => null), whisperUnavailableReason(), aiSpendThisMonthCents(), aiBudgetCents(),
  ]);
  const ai = aiConfig();
  ok(res, {
    ffmpeg: caps,
    whisper: { available: !whyNoWhisper, reason: whyNoWhisper, model: whisperConfig().model?.split("/").pop() ?? null },
    ai: { enabled: ai.enabled && ai.priced, model: ai.model, effort: ai.effort, priced: ai.priced, budgetCents: budget, spentCents: spent },
  });
}));

router.get("/production/summary", asyncHandler(async (_req, res) => {
  const [analyses, renders, episodes, series] = await Promise.all([
    query<{ status: string; n: number }>(`SELECT status, COUNT(*)::int n FROM factory_analyses GROUP BY status`),
    query<{ status: string; n: number }>(`SELECT status, COUNT(*)::int n FROM render_jobs GROUP BY status`),
    query<{ status: string; n: number }>(`SELECT status, COUNT(*)::int n FROM micro_episodes GROUP BY status`),
    query<{ status: string; n: number }>(`SELECT status, COUNT(*)::int n FROM micro_series GROUP BY status`),
  ]);
  const map = (rows: { status: string; n: number }[]) => Object.fromEntries(rows.map((r) => [r.status, r.n]));
  ok(res, { analyses: map(analyses.rows), renders: map(renders.rows), episodes: map(episodes.rows), series: map(series.rows) });
}));

// ───────────────────────── analysis ─────────────────────────
router.post("/assets/:id/analyses", requireFactoryRole(...EDITORS, "acquisition_manager"),
  validateBody(z.object({
    fileId: uuid.optional(),
    sceneThreshold: z.number().min(1).max(100).default(10),
    transcribe: z.boolean().default(true),
  })),
  asyncHandler(async (req: FactoryRequest, res) => {
    const assetId = uuid.parse(req.params.id);
    const rights = await query<{ status: string }>(`SELECT status FROM copyright_records WHERE asset_id = $1`, [assetId]);
    if (!rights.rows[0]) throw notFound("Asset not found");
    if (["rejected", "expired"].includes(rights.rows[0].status)) {
      throw unprocessable(`Rights are ${rights.rows[0].status}; this asset can't be produced`, "RIGHTS_BLOCKED");
    }
    const file = await query<{ id: string }>(
      `SELECT id FROM media_files WHERE asset_id = $1 AND role = 'original' ${req.body.fileId ? "AND id = $2" : ""}
        ORDER BY downloaded_at DESC LIMIT 1`,
      req.body.fileId ? [assetId, req.body.fileId] : [assetId]
    );
    if (!file.rows[0]) throw unprocessable("This asset has no downloaded original to analyze", "NO_ORIGINAL");
    try {
      const { rows } = await query<{ id: string }>(
        `INSERT INTO factory_analyses (asset_id, file_id, scene_threshold, transcribe, requested_by, stages)
         VALUES ($1,$2,$3,$4,$5,'{}') RETURNING id`,
        [assetId, file.rows[0].id, req.body.sceneThreshold, req.body.transcribe, req.user!.id]
      );
      await enqueueAnalysis(rows[0].id);
      await factoryAudit(req, "analysis.start", "media_asset", assetId, { analysisId: rows[0].id });
      ok(res, { id: rows[0].id }, 201);
    } catch (err) {
      if ((err as { code?: string }).code === "23505") throw conflict("An analysis of this file is already running", "ALREADY_RUNNING");
      throw err;
    }
  }));

router.get("/assets/:id/analyses", asyncHandler(async (req, res) => {
  const { rows } = await query(
    `SELECT a.*, t.segment_count, t.language, t.model AS transcript_model
       FROM factory_analyses a LEFT JOIN factory_transcripts t ON t.id = a.transcript_id
      WHERE a.asset_id = $1 ORDER BY a.created_at DESC LIMIT 20`,
    [uuid.parse(req.params.id)]
  );
  ok(res, rows);
}));

router.get("/analyses/:id", asyncHandler(async (req, res) => {
  const { a, scenes, silences, segments } = await loadAnalysis(uuid.parse(req.params.id));
  const plans = await query(
    `SELECT id, provider, model, target_episode_seconds, cost_cents, fallback_reason, created_at,
            jsonb_array_length(result->'episodes') AS episode_count
       FROM factory_story_analyses WHERE analysis_id = $1 ORDER BY created_at DESC`, [a.id]
  );
  ok(res, { ...a, scenes, silences, segments, plans: plans.rows });
}));

// ───────────────────────── episode plans ─────────────────────────
router.post("/analyses/:id/plan", requireFactoryRole(...EDITORS),
  validateBody(z.object({
    targetEpisodeSeconds: z.number().int().min(30).max(1800).default(300),
    provider: z.enum(["auto", "anthropic", "heuristic"]).default("auto"),
  })),
  asyncHandler(async (req: FactoryRequest, res) => {
    const analysisId = uuid.parse(req.params.id);
    const row = await createPlan(
      analysisId, { targetEpisodeSeconds: req.body.targetEpisodeSeconds, provider: req.body.provider, userId: req.user!.id },
      (info) => factoryAudit(req, "plan.ai", "factory_analysis", analysisId, info)
    );
    ok(res, row, row.cached ? 200 : 201);
  }));

router.get("/plans/:id", asyncHandler(async (req, res) => {
  const { rows } = await query(`SELECT * FROM factory_story_analyses WHERE id = $1`, [uuid.parse(req.params.id)]);
  if (!rows[0]) throw notFound("Plan not found");
  ok(res, rows[0]);
}));

// ───────────────────────── branding ─────────────────────────
const brandingSchema = z.object({
  name: z.string().min(2).max(120),
  intro_text: z.string().max(200).nullable().optional(),
  outro_text: z.string().max(200).nullable().optional(),
  intro_seconds: z.number().min(0).max(15).optional(),
  outro_seconds: z.number().min(0).max(20).optional(),
  background_color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  text_color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  output_width: z.union([z.literal(640), z.literal(854), z.literal(1280), z.literal(1920)]).optional(),
  output_height: z.union([z.literal(360), z.literal(480), z.literal(720), z.literal(1080)]).optional(),
  burn_captions: z.boolean().optional(),
  normalize_audio: z.boolean().optional(),
  caption_font_size: z.number().int().min(10).max(40).optional(),
  caption_box: z.boolean().optional(),
  is_default: z.boolean().optional(),
});
const BRANDING_COLS = Object.keys(brandingSchema.shape);

router.get("/branding", asyncHandler(async (_req, res) => {
  const { rows } = await query(`SELECT * FROM branding_templates ORDER BY is_default DESC, name`);
  ok(res, rows);
}));

async function writeBranding(req: FactoryRequest, id: string | null, body: Record<string, unknown>) {
  const ratio = (w?: unknown, h?: unknown) =>
    w === undefined || h === undefined || ({ 640: 360, 854: 480, 1280: 720, 1920: 1080 } as Record<number, number>)[w as number] === h;
  if (!ratio(body.output_width, body.output_height)) throw badRequest("Output size must be a 16:9 pair (e.g. 1280×720)");
  return transaction(async (c) => {
    if (body.is_default === true) await c.query(`UPDATE branding_templates SET is_default = false WHERE is_default`);
    const cols = BRANDING_COLS.filter((k) => body[k] !== undefined);
    if (id === null) {
      const { rows } = await c.query(
        `INSERT INTO branding_templates (${[...cols, "created_by"].join(",")}) VALUES (${[...cols, "created_by"].map((_, i) => `$${i + 1}`).join(",")}) RETURNING *`,
        [...cols.map((k) => body[k]), req.user!.id]
      );
      return rows[0];
    }
    if (!cols.length) throw badRequest("Nothing to update");
    const { rows } = await c.query(
      `UPDATE branding_templates SET ${cols.map((k, i) => `${k} = $${i + 2}`).join(", ")}, updated_at = NOW() WHERE id = $1 RETURNING *`,
      [id, ...cols.map((k) => body[k])]
    );
    if (!rows[0]) throw notFound("Template not found");
    return rows[0];
  });
}

router.post("/branding", requireFactoryRole("production_manager"), validateBody(brandingSchema),
  asyncHandler(async (req: FactoryRequest, res) => {
    try {
      const row = await writeBranding(req, null, req.body);
      await factoryAudit(req, "branding.create", "branding_template", row.id, req.body);
      ok(res, row, 201);
    } catch (err) {
      if ((err as { code?: string }).code === "23505") throw conflict("A template with that name already exists", "DUPLICATE");
      throw err;
    }
  }));

router.patch("/branding/:id", requireFactoryRole("production_manager"), validateBody(brandingSchema.partial()),
  asyncHandler(async (req: FactoryRequest, res) => {
    const row = await writeBranding(req, uuid.parse(req.params.id), req.body);
    await factoryAudit(req, "branding.update", "branding_template", row.id, req.body);
    ok(res, row);
  }));

// ───────────────────────── micro-series ─────────────────────────
const createSeriesSchema = z.union([
  z.object({
    planId: uuid,
    title: z.string().min(1).max(300).optional(),
    brandingTemplateId: uuid.optional(),
  }),
  z.object({
    assetId: uuid,
    fileId: uuid.optional(),
    title: z.string().min(1).max(300),
    targetEpisodeSeconds: z.number().int().min(30).max(1800).default(300),
    brandingTemplateId: uuid.optional(),
  }),
]);

router.post("/series", requireFactoryRole(...EDITORS), validateBody(createSeriesSchema),
  asyncHandler(async (req: FactoryRequest, res) => {
    const body = req.body as z.infer<typeof createSeriesSchema>;
    let seriesId: string;
    if ("planId" in body) {
      seriesId = await createSeriesFromPlan(body.planId, { title: body.title, brandingTemplateId: body.brandingTemplateId, userId: req.user!.id });
    } else {
      const file = await query<{ id: string }>(
        `SELECT id FROM media_files WHERE asset_id = $1 AND role = 'original' ${body.fileId ? "AND id = $2" : ""} ORDER BY downloaded_at DESC LIMIT 1`,
        body.fileId ? [body.assetId, body.fileId] : [body.assetId]
      );
      if (!file.rows[0]) throw unprocessable("This asset has no downloaded original", "NO_ORIGINAL");
      const branding = body.brandingTemplateId ?? (await defaultBranding());
      const s = await query<{ id: string }>(
        `INSERT INTO micro_series (asset_id, file_id, branding_template_id, title, target_episode_seconds, created_by)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
        [body.assetId, file.rows[0].id, branding, body.title, body.targetEpisodeSeconds, req.user!.id]
      );
      seriesId = s.rows[0].id;
    }
    await factoryAudit(req, "series.create", "micro_series", seriesId, body);
    ok(res, { id: seriesId }, 201);
  }));

router.get("/series/:id", asyncHandler(async (req, res) => {
  const id = uuid.parse(req.params.id);
  const s = await query<Record<string, unknown> & { asset_id: string; file_id: string; branding_template_id: string | null }>(
    `SELECT s.*, a.title AS asset_title, a.release_year AS asset_year FROM micro_series s JOIN media_assets a ON a.id = s.asset_id WHERE s.id = $1`, [id]
  );
  if (!s.rows[0]) throw notFound("Series not found");
  const series = s.rows[0];
  const file = await query<{ storage_driver: StorageDriver; storage_key: string; duration_seconds: string | null }>(
    `SELECT storage_driver, storage_key, duration_seconds FROM media_files WHERE id = $1`, [series.file_id]
  );
  const eps = await query<Record<string, unknown> & { id: string }>(
    `SELECT e.*, d.version AS edl_version, d.clips, d.total_seconds
       FROM micro_episodes e LEFT JOIN editing_decision_lists d ON d.id = e.current_edl_id
      WHERE e.series_id = $1 ORDER BY e.episode_number`, [id]
  );
  const renders = await query<Record<string, unknown> & {
    episode_id: string; out_driver: StorageDriver | null; out_key: string | null;
    srt_driver: StorageDriver | null; srt_key: string | null; vtt_driver: StorageDriver | null; vtt_key: string | null;
  }>(
    `SELECT DISTINCT ON (r.episode_id) r.id, r.episode_id, r.edl_id, r.status, r.progress, r.warnings, r.error, r.finished_at, r.created_at,
            o.storage_driver out_driver, o.storage_key out_key, o.duration_seconds out_duration, o.size_bytes out_size,
            st.storage_driver srt_driver, st.storage_key srt_key, vt.storage_driver vtt_driver, vt.storage_key vtt_key
       FROM render_jobs r
       LEFT JOIN media_files o ON o.id = r.output_file_id
       LEFT JOIN media_files st ON st.id = r.srt_file_id
       LEFT JOIN media_files vt ON vt.id = r.vtt_file_id
      WHERE r.episode_id = ANY($1::uuid[]) ORDER BY r.episode_id, r.created_at DESC`,
    [eps.rows.map((e) => e.id)]
  );
  const latest = new Map<string, unknown>();
  for (const r of renders.rows) {
    const { out_driver, out_key, srt_driver, srt_key, vtt_driver, vtt_key, ...rest } = r;
    latest.set(r.episode_id, {
      ...rest,
      preview_url: await preview(out_driver, out_key),
      srt_url: await preview(srt_driver, srt_key),
      vtt_url: await preview(vtt_driver, vtt_key),
    });
  }
  const branding = series.branding_template_id
    ? (await query(`SELECT * FROM branding_templates WHERE id = $1`, [series.branding_template_id])).rows[0] ?? null
    : null;
  ok(res, {
    ...series,
    branding,
    rights_blockers: await productionBlockers(series.asset_id),
    source: {
      duration_seconds: Number(file.rows[0]?.duration_seconds ?? 0),
      preview_url: await preview(file.rows[0]?.storage_driver ?? null, file.rows[0]?.storage_key ?? null),
    },
    episodes: eps.rows.map((e) => ({ ...e, latest_render: latest.get(e.id) ?? null })),
  });
}));

router.patch("/series/:id", requireFactoryRole(...EDITORS),
  validateBody(z.object({
    title: z.string().min(1).max(300).optional(),
    logline: z.string().max(2000).nullable().optional(),
    description: z.string().max(10000).nullable().optional(),
    branding_template_id: uuid.nullable().optional(),
    status: z.enum(["draft", "in_production", "approved", "archived"]).optional(),
  })),
  asyncHandler(async (req: FactoryRequest, res) => {
    const id = uuid.parse(req.params.id);
    if (req.body.status === "approved") {
      if (!(req.factoryRoles ?? []).some((r) => r === "production_manager" || r === "network_admin")) {
        throw new AppError(403, "Only a production manager can approve a series", "FORBIDDEN");
      }
      const open = await query<{ n: number }>(
        `SELECT COUNT(*)::int n FROM micro_episodes WHERE series_id = $1 AND status <> 'approved'`, [id]
      );
      const any = await query<{ n: number }>(`SELECT COUNT(*)::int n FROM micro_episodes WHERE series_id = $1`, [id]);
      if (!any.rows[0].n || open.rows[0].n) throw unprocessable("Every episode must be approved first", "EPISODES_NOT_APPROVED");
    }
    const cols = Object.keys(req.body).filter((k) => req.body[k] !== undefined);
    if (!cols.length) throw badRequest("Nothing to update");
    const { rows } = await query(
      `UPDATE micro_series SET ${cols.map((k, i) => `${k} = $${i + 2}`).join(", ")}, updated_at = NOW() WHERE id = $1 RETURNING *`,
      [id, ...cols.map((k) => req.body[k])]
    );
    if (!rows[0]) throw notFound("Series not found");
    await factoryAudit(req, "series.update", "micro_series", id, req.body);
    ok(res, rows[0]);
  }));

// ───────────────────────── episodes & EDLs ─────────────────────────
router.post("/series/:id/episodes", requireFactoryRole(...EDITORS),
  validateBody(z.object({ title: z.string().min(1).max(300), synopsis: z.string().max(4000).optional(), clips: clipsSchema })),
  asyncHandler(async (req: FactoryRequest, res) => {
    const seriesId = uuid.parse(req.params.id);
    const s = await query<{ file_id: string }>(`SELECT file_id FROM micro_series WHERE id = $1`, [seriesId]);
    if (!s.rows[0]) throw notFound("Series not found");
    const duration = await sourceDuration(s.rows[0].file_id);
    try {
      const id = await transaction(async (c) => {
        const n = await c.query<{ n: number }>(`SELECT COALESCE(MAX(episode_number),0)+1 AS n FROM micro_episodes WHERE series_id = $1`, [seriesId]);
        const ep = await c.query<{ id: string }>(
          `INSERT INTO micro_episodes (series_id, episode_number, title, synopsis) VALUES ($1,$2,$3,$4) RETURNING id`,
          [seriesId, n.rows[0].n, req.body.title, req.body.synopsis ?? null]
        );
        await insertEdl(c, ep.rows[0].id, req.body.clips, duration, "manual", req.user!.id);
        return ep.rows[0].id;
      });
      await factoryAudit(req, "episode.create", "micro_episode", id, { seriesId });
      ok(res, { id }, 201);
    } catch (err) {
      if (err instanceof EdlError) throw unprocessable(err.message, "INVALID_EDL");
      throw err;
    }
  }));

router.patch("/episodes/:id", requireFactoryRole(...EDITORS),
  validateBody(z.object({
    title: z.string().min(1).max(300).optional(),
    synopsis: z.string().max(4000).nullable().optional(),
    hook: z.string().max(2000).nullable().optional(),
  })),
  asyncHandler(async (req: FactoryRequest, res) => {
    const ep = await episodeContext(uuid.parse(req.params.id));
    const cols = Object.keys(req.body).filter((k) => req.body[k] !== undefined);
    if (!cols.length) throw badRequest("Nothing to update");
    // Changing an approved episode's metadata sends it back for review.
    const back = ep.status === "approved" ? ", status = 'rendered', reviewed_by = NULL, reviewed_at = NULL" : "";
    const { rows } = await query(
      `UPDATE micro_episodes SET ${cols.map((k, i) => `${k} = $${i + 2}`).join(", ")}${back}, updated_at = NOW() WHERE id = $1 RETURNING *`,
      [ep.id, ...cols.map((k) => req.body[k])]
    );
    await factoryAudit(req, "episode.update", "micro_episode", ep.id, req.body);
    ok(res, rows[0]);
  }));

router.post("/episodes/:id/edl", requireFactoryRole(...EDITORS),
  validateBody(z.object({ clips: clipsSchema, note: z.string().max(1000).optional() })),
  asyncHandler(async (req: FactoryRequest, res) => {
    const ep = await episodeContext(uuid.parse(req.params.id));
    if (ep.status === "rendering") throw conflict("A render is running for this episode; cancel it first", "RENDERING");
    const duration = await sourceDuration(ep.file_id);
    try {
      const id = await transaction((c) => insertEdl(c, ep.id, req.body.clips, duration, "manual", req.user!.id, req.body.note));
      await factoryAudit(req, "edl.create", "micro_episode", ep.id, { edlId: id });
      ok(res, { id }, 201);
    } catch (err) {
      if (err instanceof EdlError) throw unprocessable(err.message, "INVALID_EDL");
      throw err;
    }
  }));

router.get("/episodes/:id/edls", asyncHandler(async (req, res) => {
  const { rows } = await query(
    `SELECT d.*, u.email AS created_by_email FROM editing_decision_lists d LEFT JOIN users u ON u.id = d.created_by
      WHERE d.episode_id = $1 ORDER BY d.version DESC`, [uuid.parse(req.params.id)]
  );
  ok(res, rows);
}));

// ───────────────────────── renders ─────────────────────────
async function queueRender(req: FactoryRequest, episodeId: string): Promise<string> {
  const renderJobId = await queueRenderFor(episodeId, req.user!.id);
  await factoryAudit(req, "render.queue", "micro_episode", episodeId, { renderJobId });
  return renderJobId;
}

router.post("/episodes/:id/render", requireFactoryRole(...EDITORS), asyncHandler(async (req: FactoryRequest, res) => {
  ok(res, { id: await queueRender(req, uuid.parse(req.params.id)) }, 201);
}));

router.get("/renders", asyncHandler(async (req, res) => {
  const q = z.object({ status: z.string().max(20).optional() }).parse(req.query);
  const { rows } = await query(
    `SELECT r.id, r.episode_id, r.status, r.progress, r.error, r.warnings, r.attempts, r.created_at, r.started_at, r.finished_at,
            e.episode_number, e.title AS episode_title, s.id AS series_id, s.title AS series_title, d.version AS edl_version, d.total_seconds
       FROM render_jobs r JOIN micro_episodes e ON e.id = r.episode_id JOIN micro_series s ON s.id = e.series_id
       JOIN editing_decision_lists d ON d.id = r.edl_id
      ${q.status ? "WHERE r.status = $1" : ""} ORDER BY r.created_at DESC LIMIT 200`,
    q.status ? [q.status] : []
  );
  ok(res, rows);
}));

router.post("/renders/:id/:action", requireFactoryRole(...EDITORS), asyncHandler(async (req: FactoryRequest, res: Response) => {
  const id = uuid.parse(req.params.id);
  const action = z.enum(["cancel", "retry"]).parse(req.params.action);
  const { rows } = await query<{ status: string; episode_id: string; attempts: number }>(
    `SELECT status, episode_id, attempts FROM render_jobs WHERE id = $1`, [id]
  );
  const r = rows[0];
  if (!r) throw notFound("Render not found");
  if (action === "cancel") {
    if (!["queued", "running"].includes(r.status)) throw conflict(`Can't cancel a ${r.status} render`, "BAD_STATE");
    await query(`UPDATE render_jobs SET status = 'cancelled', finished_at = NOW() WHERE id = $1`, [id]);
    if (r.status === "queued") {
      await factoryRenderQueue.remove(`${id}-${r.attempts}`).catch(() => undefined);
      await query(`UPDATE micro_episodes SET status = 'draft', updated_at = NOW() WHERE id = $1 AND status = 'rendering'`, [r.episode_id]);
    }
    await factoryAudit(req, "render.cancel", "render_job", id);
    return ok(res, { ok: true });
  }
  if (!["failed", "cancelled"].includes(r.status)) throw conflict(`Can't retry a ${r.status} render`, "BAD_STATE");
  ok(res, { id: await queueRender(req, r.episode_id) }, 201);
}));

// ───────────────────────── production review ─────────────────────────
router.post("/episodes/:id/review", requireFactoryRole("production_manager"),
  validateBody(z.object({ action: z.enum(["approve", "reject"]), note: z.string().max(4000).optional() })),
  asyncHandler(async (req: FactoryRequest, res) => {
    const ep = await episodeContext(uuid.parse(req.params.id));
    const note = (req.body.note ?? "").trim();
    if (req.body.action === "reject") {
      if (!note) throw badRequest("A note is required to reject an episode", "NOTE_REQUIRED");
      await query(
        `UPDATE micro_episodes SET status = 'rejected', reviewed_by = $2, reviewed_at = NOW(), review_note = $3, approved_render_id = NULL, updated_at = NOW() WHERE id = $1`,
        [ep.id, req.user!.id, note]
      );
      await factoryAudit(req, "episode.reject", "micro_episode", ep.id, { note });
      return ok(res, { status: "rejected" });
    }
    const renderJobId = await approveEpisode(ep.id, req.user!.id, note);
    await factoryAudit(req, "episode.approve", "micro_episode", ep.id, { renderJobId, note: note || null });
    ok(res, { status: "approved", renderJobId });
  }));

// Bulk: every episode of a series in one call. Same rules as the single
// routes; a skipped episode says why. Nothing here touches rights.
router.post("/series/:id/render-all", requireFactoryRole(...EDITORS), asyncHandler(async (req: FactoryRequest, res) => {
  const seriesId = uuid.parse(req.params.id);
  const r = await renderAll(seriesId, req.user!.id);
  for (const d of r.done) await factoryAudit(req, "render.queue", "micro_episode", d.episodeId, { renderJobId: d.renderJobId, bulk: true });
  ok(res, r);
}));

router.post("/series/:id/episodes/approve-all", requireFactoryRole("production_manager"),
  validateBody(z.object({ note: z.string().max(4000).optional(), approveSeries: z.boolean().default(true) })),
  asyncHandler(async (req: FactoryRequest, res) => {
    const seriesId = uuid.parse(req.params.id);
    const r = await approveAll(seriesId, req.user!.id, req.body.note);
    for (const d of r.done) await factoryAudit(req, "episode.approve", "micro_episode", d.episodeId, { renderJobId: d.renderJobId, note: req.body.note ?? null, bulk: true });
    const seriesApproved = req.body.approveSeries ? await approveSeriesIfComplete(seriesId) : false;
    if (seriesApproved) await factoryAudit(req, "series.update", "micro_series", seriesId, { status: "approved", bulk: true });
    ok(res, { ...r, seriesApproved });
  }));

export default router;
