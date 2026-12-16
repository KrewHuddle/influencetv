/**
 * Media Factory batch pipeline API: start a run per asset, watch it, cancel or
 * resume it. Mounted at /api/factory next to the other factory routers.
 *
 * Roles: starting, cancelling and resuming a run needs production_manager
 * (the run approves episodes on their behalf, so it is their act); anyone with
 * factory access can read. A run never approves rights: it parks in
 * waiting_rights until a copyright reviewer approves the asset.
 */
import { Router, type Router as ExpressRouter } from "express";
import { z } from "zod";
import { query } from "../config/database";
import { authenticate } from "../middleware/auth";
import { badRequest, notFound } from "../middleware/errorHandler";
import { asyncHandler } from "../utils/asyncHandler";
import { ok } from "../utils/response";
import { validateBody } from "../utils/validate";
import { factoryAudit, requireFactoryAccess, requireFactoryRole, type FactoryRequest } from "../services/factory/roles";
import { RATINGS } from "../services/factory/publish";
import { DEFAULT_PIPELINE_OPTIONS, PIPELINE_STATUSES, cancelRun, loadRun, resumeRun, startRun } from "../services/factory/pipeline";

const router: ExpressRouter = Router();
router.use(authenticate, requireFactoryAccess);

const uuid = z.string().uuid();

export const pipelineOptionsSchema = z.object({
  targetEpisodeSeconds: z.number().int().min(30).max(1800).default(DEFAULT_PIPELINE_OPTIONS.targetEpisodeSeconds),
  planner: z.enum(["auto", "anthropic", "heuristic"]).default(DEFAULT_PIPELINE_OPTIONS.planner),
  transcribe: z.boolean().default(DEFAULT_PIPELINE_OPTIONS.transcribe),
  sceneThreshold: z.number().min(1).max(100).default(DEFAULT_PIPELINE_OPTIONS.sceneThreshold),
  collectionId: uuid.nullable().default(null),
  brandingTemplateId: uuid.nullable().default(null),
  territory: z.string().trim().length(2).default(DEFAULT_PIPELINE_OPTIONS.territory),
  rating: z.enum(RATINGS).nullable().default(null),
  reviewBeforeApproval: z.boolean().default(DEFAULT_PIPELINE_OPTIONS.reviewBeforeApproval),
});

export const startRunsSchema = z.object({
  assetIds: z.array(uuid).min(1).max(50),
  options: pipelineOptionsSchema.default({}),
});

router.post("/pipeline/runs", requireFactoryRole("production_manager"), validateBody(startRunsSchema),
  asyncHandler(async (req: FactoryRequest, res) => {
    const body = req.body as z.infer<typeof startRunsSchema>;
    if (!body.options.reviewBeforeApproval && !body.options.collectionId) {
      throw badRequest("Publishing needs a collection: set collectionId, or set reviewBeforeApproval to stop after rendering", "COLLECTION_REQUIRED");
    }
    const known = await query<{ id: string }>(`SELECT id FROM media_assets WHERE id = ANY($1::uuid[])`, [body.assetIds]);
    const knownIds = new Set(known.rows.map((r) => r.id));
    const results: Array<{ assetId: string; runId?: string; created?: boolean; error?: string }> = [];
    for (const assetId of body.assetIds) {
      if (!knownIds.has(assetId)) { results.push({ assetId, error: "Asset not found" }); continue; }
      const r = await startRun({ assetId, options: body.options, userId: req.user!.id });
      results.push({ assetId, runId: r.id, created: r.created });
      if (r.created) await factoryAudit(req, "pipeline.start", "factory_pipeline_run", r.id, { assetId, options: body.options });
    }
    ok(res, { results }, 201);
  }));

router.get("/pipeline/runs", asyncHandler(async (req, res) => {
  const p = z.object({
    status: z.enum(PIPELINE_STATUSES).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  }).parse(req.query);
  const { rows } = await query(
    `SELECT r.id, r.asset_id, r.status, r.step, r.options, r.analysis_id, r.plan_id, r.series_id, r.error, r.ticks,
            r.created_at, r.updated_at, r.finished_at, a.title AS asset_title, a.release_year AS asset_year, a.thumbnail_url,
            s.title AS series_title, u.email AS created_by_email,
            (SELECT COUNT(*)::int FROM micro_episodes e WHERE e.series_id = r.series_id) AS episode_count,
            (SELECT COUNT(*)::int FROM micro_episodes e WHERE e.series_id = r.series_id AND e.status IN ('rendered','approved')) AS rendered_count,
            (SELECT COUNT(*)::int FROM micro_episodes e WHERE e.series_id = r.series_id AND e.status = 'approved') AS approved_count,
            (SELECT COUNT(*)::int FROM micro_episodes e JOIN videos v ON v.factory_episode_id = e.id
              WHERE e.series_id = r.series_id AND v.status = 'ready') AS live_count,
            (SELECT COUNT(*)::int FROM micro_episodes e JOIN videos v ON v.factory_episode_id = e.id
              WHERE e.series_id = r.series_id AND v.status IN ('uploading','processing')) AS transcoding_count,
            c.status AS rights_status
       FROM factory_pipeline_runs r
       JOIN media_assets a ON a.id = r.asset_id
       LEFT JOIN copyright_records c ON c.asset_id = r.asset_id
       LEFT JOIN micro_series s ON s.id = r.series_id
       LEFT JOIN users u ON u.id = r.created_by
      ${p.status ? "WHERE r.status = $2" : ""}
      ORDER BY CASE r.status WHEN 'running' THEN 0 WHEN 'queued' THEN 1 WHEN 'waiting_rights' THEN 2 WHEN 'failed' THEN 3 ELSE 4 END,
               r.updated_at DESC
      LIMIT $1`,
    p.status ? [p.limit, p.status] : [p.limit]
  );
  ok(res, rows);
}));

router.get("/pipeline/runs/:id", asyncHandler(async (req, res) => {
  const run = await loadRun(uuid.parse(req.params.id));
  if (!run) throw notFound("Run not found");
  ok(res, run);
}));

router.post("/pipeline/runs/:id/cancel", requireFactoryRole("production_manager"), asyncHandler(async (req: FactoryRequest, res) => {
  const id = uuid.parse(req.params.id);
  if (!(await cancelRun(id))) throw badRequest("This run is not live", "BAD_STATE");
  await factoryAudit(req, "pipeline.cancel", "factory_pipeline_run", id);
  ok(res, { ok: true });
}));

router.post("/pipeline/runs/:id/resume", requireFactoryRole("production_manager"), asyncHandler(async (req: FactoryRequest, res) => {
  const id = uuid.parse(req.params.id);
  if (!(await resumeRun(id))) throw badRequest("This run is not live", "BAD_STATE");
  await factoryAudit(req, "pipeline.resume", "factory_pipeline_run", id);
  ok(res, { ok: true });
}));

export default router;
