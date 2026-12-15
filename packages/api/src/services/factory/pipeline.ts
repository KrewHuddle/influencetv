/**
 * Media Factory batch pipeline: put an asset through the whole production
 * chain unattended. A run is a row in factory_pipeline_runs that moves through
 *
 *   acquire → analyze → plan → series → render → approve → publish → done
 *
 * one tick at a time. `tick()` is called by the factory-pipeline worker; a step
 * that is waiting on another worker (a download, an analysis, renders)
 * reschedules itself with a delay. The step logic lives in `advance()`, which
 * takes a small Deps object so it is testable without a database.
 *
 * Rights: the run NEVER changes a copyright record. Analysis, planning and
 * creating the series need no approval; before rendering (and again before
 * approving and publishing) it checks the asset's rights. When they are not
 * cleared it parks in `waiting_rights` and schedules nothing; the copyright
 * approval route calls resumeRunsForAsset(), which ticks it again.
 */
import { query } from "../../config/database";
import { enqueueAnalysis, enqueuePipelineTick } from "../../config/queue";
import { logger } from "../../config/logger";
import { AppError } from "../../middleware/errorHandler";
import { APPROVED, productionBlockers } from "./copyright";
import { PublishError, publishEpisode, type Rating } from "./publish";

const DEFAULT_TERRITORY = (process.env.FACTORY_DEFAULT_TERRITORY ?? "US").toUpperCase();
import { approveAll, approveSeriesIfComplete, createPlan, createSeriesFromPlan, renderAll, type PlanProvider } from "./production";

export const PIPELINE_STEPS = ["acquire", "analyze", "plan", "series", "render", "approve", "publish", "done"] as const;
export type PipelineStep = (typeof PIPELINE_STEPS)[number];
export const PIPELINE_STATUSES = ["queued", "running", "waiting_rights", "done", "failed", "cancelled"] as const;
export type PipelineStatus = (typeof PIPELINE_STATUSES)[number];
export const LIVE_PIPELINE_STATUSES: PipelineStatus[] = ["queued", "running", "waiting_rights"];

export interface PipelineOptions {
  targetEpisodeSeconds: number;
  planner: PlanProvider;
  transcribe: boolean;
  sceneThreshold: number;
  collectionId: string | null;
  brandingTemplateId: string | null;
  territory: string;
  rating: Rating | null;
  /** Stop after rendering so a human reviews every episode. Default false: approve and publish. */
  reviewBeforeApproval: boolean;
}

export const DEFAULT_PIPELINE_OPTIONS: PipelineOptions = {
  targetEpisodeSeconds: 240, planner: "auto", transcribe: false, sceneThreshold: 10, collectionId: null, brandingTemplateId: null,
  territory: DEFAULT_TERRITORY, rating: null, reviewBeforeApproval: false,
};

export interface PipelineRun {
  id: string; asset_id: string; status: PipelineStatus; step: PipelineStep; options: PipelineOptions;
  analysis_id: string | null; plan_id: string | null; series_id: string | null;
  log: LogEntry[]; error: string | null; ticks: number; created_by: string;
}

export interface LogEntry { at: string; step: PipelineStep; message: string }

/** What a tick decided: the run's new state, and when to look again. */
export interface Outcome {
  status: PipelineStatus;
  step: PipelineStep;
  patch?: Partial<Pick<PipelineRun, "analysis_id" | "plan_id" | "series_id">>;
  log?: string;
  error?: string;
  /** Milliseconds until the next tick; undefined means no tick is scheduled. */
  again?: number;
}

export interface Deps {
  originalFile(assetId: string): Promise<{ id: string; duration: number | null } | null>;
  acquisition(assetId: string): Promise<{ status: string; error: string | null } | null>;
  rightsStatus(assetId: string): Promise<string | null>;
  productionBlockers(assetId: string): Promise<string[]>;
  completedAnalysis(fileId: string, transcribe: boolean): Promise<string | null>;
  startAnalysis(assetId: string, fileId: string, opts: PipelineOptions, userId: string): Promise<string>;
  analysisStatus(analysisId: string): Promise<{ status: string; error: string | null } | null>;
  createPlan(analysisId: string, opts: PipelineOptions, userId: string): Promise<{ id: string; provider: string; episodes: number; fallbackReason: string | null }>;
  createSeries(planId: string, opts: PipelineOptions, userId: string): Promise<string>;
  collectionActive(collectionId: string): Promise<boolean>;
  renderAll(seriesId: string, userId: string): Promise<{ queued: number; skipped: Array<{ code: string; reason: string }> }>;
  episodeStates(seriesId: string): Promise<{ total: number; approved: number; rendered: number; live: number; failed: Array<{ episodeNumber: number; error: string | null }> }>;
  approveAll(seriesId: string, userId: string): Promise<{ approved: number; skipped: Array<{ code: string; reason: string }>; seriesApproved: boolean }>;
  publishAll(seriesId: string, opts: PipelineOptions, userId: string): Promise<{ published: number; errors: Array<{ code: string; message: string }> }>;
}

const POLL_DOWNLOAD = 60_000;
const POLL_ANALYSIS = 30_000;
const POLL_RENDER = 60_000;
const ACQUISITION_DEAD = ["failed", "cancelled"];

const fail = (step: PipelineStep, error: string): Outcome => ({ status: "failed", step, error, log: error });
const wait = (step: PipelineStep, reasons: string[]): Outcome => ({
  status: "waiting_rights", step, log: `Waiting for rights approval: ${reasons.join("; ")}`,
});

/** One step of the machine. Pure apart from `deps`; never throws for expected states. */
export async function advance(run: PipelineRun, deps: Deps): Promise<Outcome> {
  const o = { ...DEFAULT_PIPELINE_OPTIONS, ...(run.options ?? {}) };
  const user = run.created_by;

  // Rejected or expired rights end the run at any step; the asset can't be produced.
  const rights = await deps.rightsStatus(run.asset_id);
  if (rights === null) return fail(run.step, "No copyright record for this asset");
  if (["rejected", "expired_permission", "expired"].includes(rights)) return fail(run.step, `Rights are ${rights}; this asset can't be produced`);

  switch (run.step) {
    case "acquire": {
      const file = await deps.originalFile(run.asset_id);
      if (file) return { status: "running", step: "analyze", log: "Original download is on disk", again: 0 };
      const acq = await deps.acquisition(run.asset_id);
      if (!acq) return fail("acquire", "No download has been queued for this asset");
      if (ACQUISITION_DEAD.includes(acq.status)) return fail("acquire", `Download ${acq.status}${acq.error ? `: ${acq.error}` : ""}`);
      return { status: "running", step: "acquire", again: POLL_DOWNLOAD };
    }
    case "analyze": {
      if (!run.analysis_id) {
        const file = await deps.originalFile(run.asset_id);
        if (!file) return fail("analyze", "The original file disappeared");
        const existing = await deps.completedAnalysis(file.id, o.transcribe);
        if (existing) return { status: "running", step: "plan", patch: { analysis_id: existing }, log: "Reusing a completed analysis of this file", again: 0 };
        const id = await deps.startAnalysis(run.asset_id, file.id, o, user);
        return { status: "running", step: "analyze", patch: { analysis_id: id }, log: `Analysis started${o.transcribe ? " with transcription" : " (scenes and silences only)"}`, again: POLL_ANALYSIS };
      }
      const a = await deps.analysisStatus(run.analysis_id);
      if (!a) return fail("analyze", "The analysis row disappeared");
      if (a.status === "completed") return { status: "running", step: "plan", log: "Analysis completed", again: 0 };
      if (a.status === "failed") return fail("analyze", `Analysis failed${a.error ? `: ${a.error}` : ""}`);
      return { status: "running", step: "analyze", again: POLL_ANALYSIS };
    }
    case "plan": {
      if (!run.analysis_id) return fail("plan", "No analysis to plan from");
      const p = await deps.createPlan(run.analysis_id, o, user);
      if (!p.episodes) return fail("plan", "The plan has no episodes");
      return {
        status: "running", step: "series", patch: { plan_id: p.id },
        log: `Planned ${p.episodes} episodes with the ${p.provider} planner${p.fallbackReason ? ` (${p.fallbackReason})` : ""}`, again: 0,
      };
    }
    case "series": {
      if (!run.plan_id) return fail("series", "No plan to build the series from");
      if (o.collectionId && !(await deps.collectionActive(o.collectionId))) return fail("series", "The chosen collection is missing or archived");
      const id = await deps.createSeries(run.plan_id, o, user);
      return { status: "running", step: "render", patch: { series_id: id }, log: "Series created with one draft episode per planned episode", again: 0 };
    }
    case "render": {
      if (!run.series_id) return fail("render", "No series to render");
      const blockers = await deps.productionBlockers(run.asset_id);
      if (blockers.length) return wait("render", blockers);
      const st = await deps.episodeStates(run.series_id);
      if (!st.total) return fail("render", "The series has no episodes");
      if (st.failed.length) {
        return fail("render", `${st.failed.length} render(s) failed: ${st.failed.map((f) => `#${f.episodeNumber} ${f.error ?? "unknown error"}`).join("; ")}`);
      }
      if (st.rendered + st.approved === st.total) {
        if (o.reviewBeforeApproval) return { status: "done", step: "done", log: "All episodes rendered; stopping here for human review (reviewBeforeApproval)" };
        return { status: "running", step: "approve", log: "All episodes rendered", again: 0 };
      }
      if (st.live) return { status: "running", step: "render", again: POLL_RENDER };
      const r = await deps.renderAll(run.series_id, user);
      const blocked = r.skipped.find((s) => s.code === "RIGHTS_BLOCKED");
      if (blocked) return wait("render", [blocked.reason]);
      const hard = r.skipped.find((s) => s.code === "NO_BRANDING" || s.code === "NO_EDL");
      if (!r.queued && hard) return fail("render", hard.reason);
      if (!r.queued) return fail("render", `Nothing to render: ${r.skipped.map((s) => s.reason).join("; ") || "no episodes need a render"}`);
      return { status: "running", step: "render", log: `Queued ${r.queued} render(s)`, again: POLL_RENDER };
    }
    case "approve": {
      if (!run.series_id) return fail("approve", "No series to approve");
      if (!APPROVED.includes(rights as (typeof APPROVED)[number])) return wait("approve", [`Rights status is ${rights}`]);
      const r = await deps.approveAll(run.series_id, user);
      if (!r.seriesApproved) {
        const reasons = r.skipped.filter((s) => s.code !== "APPROVED").map((s) => s.reason);
        return fail("approve", `Could not approve every episode: ${reasons.join("; ") || "unknown reason"}`);
      }
      return { status: "running", step: "publish", log: `Approved ${r.approved} episode(s) and the series`, again: 0 };
    }
    case "publish": {
      if (!run.series_id) return fail("publish", "No series to publish");
      const r = await deps.publishAll(run.series_id, o, user);
      const rightsErr = r.errors.find((e) => e.code === "RIGHTS_BLOCKED");
      if (rightsErr) return wait("publish", [rightsErr.message]);
      if (r.errors.length) return fail("publish", r.errors.map((e) => `${e.code}: ${e.message}`).join("; "));
      return { status: "done", step: "done", log: `Published ${r.published} episode(s); transcodes are queued` };
    }
    case "done":
      return { status: "done", step: "done" };
  }
}

// ───────────────────────── database-backed deps ─────────────────────────
export const dbDeps: Deps = {
  async originalFile(assetId) {
    const { rows } = await query<{ id: string; duration_seconds: string | null }>(
      `SELECT id, duration_seconds FROM media_files WHERE asset_id = $1 AND role = 'original' ORDER BY downloaded_at DESC LIMIT 1`, [assetId]
    );
    return rows[0] ? { id: rows[0].id, duration: rows[0].duration_seconds === null ? null : Number(rows[0].duration_seconds) } : null;
  },
  async acquisition(assetId) {
    const { rows } = await query<{ status: string; error: string | null }>(
      `SELECT status, error FROM acquisition_jobs WHERE asset_id = $1 ORDER BY created_at DESC LIMIT 1`, [assetId]
    );
    return rows[0] ?? null;
  },
  async rightsStatus(assetId) {
    const { rows } = await query<{ status: string }>(`SELECT status FROM copyright_records WHERE asset_id = $1`, [assetId]);
    return rows[0]?.status ?? null;
  },
  productionBlockers,
  async completedAnalysis(fileId, transcribe) {
    const { rows } = await query<{ id: string }>(
      `SELECT id FROM factory_analyses WHERE file_id = $1 AND status = 'completed' AND ($2 = false OR transcript_id IS NOT NULL)
        ORDER BY finished_at DESC LIMIT 1`, [fileId, transcribe]
    );
    return rows[0]?.id ?? null;
  },
  async startAnalysis(assetId, fileId, opts, userId) {
    try {
      const { rows } = await query<{ id: string }>(
        `INSERT INTO factory_analyses (asset_id, file_id, scene_threshold, transcribe, requested_by, stages)
         VALUES ($1,$2,$3,$4,$5,'{}') RETURNING id`,
        [assetId, fileId, opts.sceneThreshold, opts.transcribe, userId]
      );
      await enqueueAnalysis(rows[0].id);
      return rows[0].id;
    } catch (err) {
      if ((err as { code?: string }).code !== "23505") throw err;
      // One is already queued or running for this file: follow it.
      const { rows } = await query<{ id: string }>(
        `SELECT id FROM factory_analyses WHERE file_id = $1 AND status IN ('queued','running') ORDER BY created_at DESC LIMIT 1`, [fileId]
      );
      return rows[0].id;
    }
  },
  async analysisStatus(analysisId) {
    const { rows } = await query<{ status: string; error: string | null }>(`SELECT status, error FROM factory_analyses WHERE id = $1`, [analysisId]);
    return rows[0] ?? null;
  },
  async createPlan(analysisId, opts, userId) {
    const row = await createPlan(analysisId, { targetEpisodeSeconds: opts.targetEpisodeSeconds, provider: opts.planner, userId });
    const result = row.result as { episodes?: unknown[] } | undefined;
    return { id: row.id, provider: row.provider, episodes: result?.episodes?.length ?? 0, fallbackReason: (row.fallback_reason as string | null) ?? null };
  },
  async createSeries(planId, opts, userId) {
    const id = await createSeriesFromPlan(planId, { brandingTemplateId: opts.brandingTemplateId, userId });
    if (opts.collectionId) await query(`UPDATE micro_series SET collection_id = $2, updated_at = NOW() WHERE id = $1`, [id, opts.collectionId]);
    return id;
  },
  async collectionActive(collectionId) {
    const { rows } = await query<{ status: string }>(`SELECT status FROM programming_collections WHERE id = $1`, [collectionId]);
    return rows[0]?.status === "active";
  },
  async renderAll(seriesId, userId) {
    const r = await renderAll(seriesId, userId);
    return { queued: r.done.length, skipped: r.skipped.map((s) => ({ code: s.code, reason: s.reason })) };
  },
  async episodeStates(seriesId) {
    const { rows } = await query<{ total: number; approved: number; rendered: number; live: number }>(
      `SELECT COUNT(*)::int total,
              COUNT(*) FILTER (WHERE e.status = 'approved')::int approved,
              COUNT(*) FILTER (WHERE e.status = 'rendered')::int rendered,
              COUNT(*) FILTER (WHERE e.status = 'rendering'
                 OR EXISTS (SELECT 1 FROM render_jobs r WHERE r.episode_id = e.id AND r.status IN ('queued','running')))::int live
         FROM micro_episodes e WHERE e.series_id = $1`, [seriesId]
    );
    // A draft episode whose latest render against the current edit failed.
    const failed = await query<{ episode_number: number; error: string | null }>(
      `SELECT e.episode_number, r.error
         FROM micro_episodes e
         JOIN LATERAL (SELECT status, error FROM render_jobs r WHERE r.episode_id = e.id AND r.edl_id = e.current_edl_id
                        ORDER BY r.created_at DESC LIMIT 1) r ON true
        WHERE e.series_id = $1 AND e.status = 'draft' AND r.status = 'failed' ORDER BY e.episode_number`, [seriesId]
    );
    return { ...rows[0], failed: failed.rows.map((f) => ({ episodeNumber: f.episode_number, error: f.error })) };
  },
  async approveAll(seriesId, userId) {
    try {
      const r = await approveAll(seriesId, userId, "Approved by the batch pipeline");
      const seriesApproved = await approveSeriesIfComplete(seriesId);
      return { approved: r.done.length, skipped: r.skipped.map((s) => ({ code: s.code, reason: s.reason })), seriesApproved };
    } catch (err) {
      if (err instanceof AppError && err.code === "RIGHTS_BLOCKED") {
        const blockers = ((err.extra as { blockers?: string[] } | undefined)?.blockers ?? [err.message]).join("; ");
        return { approved: 0, skipped: [{ code: "RIGHTS_BLOCKED", reason: blockers }], seriesApproved: false };
      }
      throw err;
    }
  },
  async publishAll(seriesId, opts, userId) {
    const { rows } = await query<{ id: string }>(
      `SELECT e.id FROM micro_episodes e
        WHERE e.series_id = $1 AND e.status = 'approved'
          AND NOT EXISTS (SELECT 1 FROM videos v WHERE v.factory_episode_id = e.id AND v.status IN ('uploading','processing','ready'))
        ORDER BY e.episode_number`, [seriesId]
    );
    let published = 0;
    const errors: Array<{ code: string; message: string }> = [];
    for (const e of rows) {
      try {
        await publishEpisode(e.id, userId, { territory: opts.territory.toUpperCase(), rating: opts.rating ?? undefined });
        published++;
      } catch (err) {
        if (!(err instanceof PublishError)) throw err;
        errors.push({ code: err.code, message: err.message });
        break; // a gate on the series fails every episode the same way
      }
    }
    return { published, errors };
  },
};

// ───────────────────────── runs ─────────────────────────
export async function loadRun(runId: string): Promise<PipelineRun | null> {
  const { rows } = await query<PipelineRun>(`SELECT * FROM factory_pipeline_runs WHERE id = $1`, [runId]);
  return rows[0] ?? null;
}

async function audit(run: PipelineRun, action: string, data: unknown): Promise<void> {
  await query(
    `INSERT INTO audit_log (admin_id, action, target_type, target_id, new_values) VALUES ($1,$2,'factory_pipeline_run',$3,$4)`,
    [run.created_by, `factory.pipeline.${action}`, run.id, JSON.stringify(data)]
  ).catch(() => undefined);
}

/**
 * Advance one run and schedule its next tick. The worker calls this; a tick
 * for a run that is no longer live does nothing.
 */
export async function tick(runId: string, deps: Deps = dbDeps): Promise<Outcome | null> {
  const run = await loadRun(runId);
  if (!run || !LIVE_PIPELINE_STATUSES.includes(run.status)) return null;
  let out: Outcome;
  try {
    out = await advance(run, deps);
  } catch (err) {
    const msg = err instanceof AppError ? `${err.code ?? "ERROR"}: ${err.message}` : ((err as Error).message ?? String(err));
    logger.warn({ runId, step: run.step, err: msg }, "Factory pipeline step threw");
    out = fail(run.step, msg.slice(0, 1000));
  }
  const entry: LogEntry | null = out.log ? { at: new Date().toISOString(), step: run.step, message: out.log } : null;
  const finished = !LIVE_PIPELINE_STATUSES.includes(out.status) || out.status === "waiting_rights";
  await query(
    `UPDATE factory_pipeline_runs
        SET status = $2, step = $3, error = $4, ticks = ticks + 1, updated_at = NOW(),
            analysis_id = COALESCE($5, analysis_id), plan_id = COALESCE($6, plan_id), series_id = COALESCE($7, series_id),
            log = CASE WHEN $8::jsonb IS NULL THEN log ELSE log || $8::jsonb END,
            finished_at = CASE WHEN $2 IN ('done','failed','cancelled') THEN NOW() ELSE NULL END
      WHERE id = $1`,
    [run.id, out.status, out.step, out.error ?? null, out.patch?.analysis_id ?? null, out.patch?.plan_id ?? null, out.patch?.series_id ?? null,
     entry ? JSON.stringify([entry]) : null]
  );
  if (finished || out.status === "failed") await audit(run, out.status, { step: out.step, error: out.error ?? null });
  if (LIVE_PIPELINE_STATUSES.includes(out.status) && out.status !== "waiting_rights" && out.again !== undefined) {
    await enqueuePipelineTick(run.id, run.ticks + 1, out.again);
  }
  return out;
}

export interface StartRunInput { assetId: string; options: Partial<PipelineOptions>; userId: string }

/** Create a run and queue its first tick. One live run per asset. */
export async function startRun(input: StartRunInput): Promise<{ id: string; created: boolean }> {
  const options: PipelineOptions = { ...DEFAULT_PIPELINE_OPTIONS, ...input.options };
  try {
    const { rows } = await query<{ id: string }>(
      `INSERT INTO factory_pipeline_runs (asset_id, options, created_by, log)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [input.assetId, JSON.stringify(options), input.userId,
       JSON.stringify([{ at: new Date().toISOString(), step: "acquire", message: "Run created" }])]
    );
    await enqueuePipelineTick(rows[0].id, 0);
    return { id: rows[0].id, created: true };
  } catch (err) {
    if ((err as { code?: string }).code !== "23505") throw err;
    const { rows } = await query<{ id: string }>(
      `SELECT id FROM factory_pipeline_runs WHERE asset_id = $1 AND status IN ('queued','running','waiting_rights')`, [input.assetId]
    );
    return { id: rows[0].id, created: false };
  }
}

/** Tick a parked or stalled run again (after a rights approval, or by hand). */
export async function resumeRun(runId: string): Promise<boolean> {
  const run = await loadRun(runId);
  if (!run || !LIVE_PIPELINE_STATUSES.includes(run.status)) return false;
  await query(
    `UPDATE factory_pipeline_runs SET status = 'running', updated_at = NOW(),
            log = log || $2::jsonb WHERE id = $1`,
    [runId, JSON.stringify([{ at: new Date().toISOString(), step: run.step, message: "Resumed" }])]
  );
  await enqueuePipelineTick(runId, run.ticks + 1, 0);
  return true;
}

/** Called when an asset's rights change: wake every run parked on them. */
export async function resumeRunsForAsset(assetId: string): Promise<number> {
  const { rows } = await query<{ id: string }>(
    `SELECT id FROM factory_pipeline_runs WHERE asset_id = $1 AND status = 'waiting_rights'`, [assetId]
  );
  let n = 0;
  for (const r of rows) if (await resumeRun(r.id).catch(() => false)) n++;
  return n;
}

export async function cancelRun(runId: string): Promise<boolean> {
  const { rowCount } = await query(
    `UPDATE factory_pipeline_runs SET status = 'cancelled', finished_at = NOW(), updated_at = NOW(),
            log = log || $2::jsonb
      WHERE id = $1 AND status IN ('queued','running','waiting_rights')`,
    [runId, JSON.stringify([{ at: new Date().toISOString(), step: "done", message: "Cancelled; renders already queued keep running" }])]
  );
  return (rowCount ?? 0) > 0;
}

/** On worker start: re-queue a tick for every run the database says is live. */
export async function recoverRuns(): Promise<void> {
  const { rows } = await query<{ id: string; ticks: number }>(
    `SELECT id, ticks FROM factory_pipeline_runs WHERE status IN ('queued','running')`
  );
  for (const r of rows) await enqueuePipelineTick(r.id, r.ticks + 1, 5_000).catch(() => undefined);
}
