/**
 * Media Factory production steps shared by the HTTP routes
 * (routes/factoryProduction.ts) and the batch pipeline (services/factory/pipeline.ts):
 * load an analysis, plan episodes from it, create a series from a plan, queue a
 * render and approve a rendered episode.
 *
 * Every function takes the acting user's id, never a request: the pipeline
 * runs in the worker on behalf of whoever started the run. Errors are AppErrors
 * so the routes can pass them straight through; the pipeline reads their code.
 *
 * Rights: queueRender needs approved rights that allow derivative works
 * (productionBlockers); approveEpisode needs full publishability
 * (assertPublishable). Nothing here changes a copyright record.
 */
import { query, transaction } from "../../config/database";
import { enqueueRender } from "../../config/queue";
import { AppError, notFound } from "../../middleware/errorHandler";
import { NotPublishableError, assertPublishable, productionBlockers } from "./copyright";
import { EdlError, normalizeClips } from "./edl";
import type { Scene, Silence, TranscriptSegment } from "./analysis";
import {
  AiUnavailableError, aiConfig, aiPlan, buildPlanPrompt, cutPoints, HEURISTIC_PLANNER_VERSION, hashInput, heuristicPlan,
  sanitizePlan, type EpisodePlan,
} from "./storyPlan";

export const conflict = (message: string, code: string): AppError => new AppError(409, message, code);
export const unprocessable = (message: string, code: string, extra?: Record<string, unknown>): AppError =>
  new AppError(422, message, code, extra);

// ───────────────────────── analysis ─────────────────────────
export interface AnalysisRow {
  id: string; asset_id: string; file_id: string; status: string; duration_seconds: string | null;
  silences: [number, number][]; transcript_id: string | null;
}

export async function loadAnalysis(id: string): Promise<{
  a: AnalysisRow; scenes: Scene[]; silences: Silence[]; segments: TranscriptSegment[];
}> {
  const { rows } = await query<AnalysisRow>(`SELECT * FROM factory_analyses WHERE id = $1`, [id]);
  const a = rows[0];
  if (!a) throw notFound("Analysis not found");
  const sc = await query<{ idx: number; start_seconds: string; end_seconds: string; cut_score: string | null }>(
    `SELECT idx, start_seconds, end_seconds, cut_score FROM factory_scenes WHERE analysis_id = $1 ORDER BY idx`, [id]
  );
  const seg = a.transcript_id
    ? await query<{ idx: number; start_seconds: string; end_seconds: string; text: string }>(
        `SELECT idx, start_seconds, end_seconds, text FROM factory_transcript_segments WHERE transcript_id = $1 ORDER BY idx`,
        [a.transcript_id]
      )
    : { rows: [] };
  return {
    a,
    scenes: sc.rows.map((s) => ({ idx: s.idx, start: Number(s.start_seconds), end: Number(s.end_seconds), cutScore: s.cut_score === null ? null : Number(s.cut_score) })),
    silences: (a.silences ?? []).map(([s, e]) => ({ start: Number(s), end: Number(e) })),
    segments: seg.rows.map((s) => ({ idx: s.idx, start: Number(s.start_seconds), end: Number(s.end_seconds), text: s.text })),
  };
}

// ───────────────────────── episode plans ─────────────────────────
export type PlanProvider = "auto" | "anthropic" | "heuristic";

export interface PlanOptions {
  targetEpisodeSeconds: number;
  provider: PlanProvider;
  userId: string;
}

export type PlanRow = Record<string, unknown> & { id: string; provider: string; cached?: boolean };

/**
 * Plan episodes for a completed analysis. `auto` tries the AI planner when a
 * transcript exists and falls back to the heuristic cut-point planner,
 * recording why. A plan for the same inputs is reused (one row per
 * analysis/provider/model/input hash). `onAiPlan` reports a paid AI call.
 */
export async function createPlan(
  analysisId: string, opts: PlanOptions, onAiPlan?: (info: { model: string; costCents: number }) => Promise<void>
): Promise<PlanRow> {
  const { a, scenes, silences, segments } = await loadAnalysis(analysisId);
  if (a.status !== "completed") throw unprocessable("Analysis has not finished", "ANALYSIS_NOT_READY");
  const duration = Number(a.duration_seconds ?? 0);
  if (duration <= 0) throw unprocessable("Analysis has no duration", "ANALYSIS_NOT_READY");
  const target = opts.targetEpisodeSeconds;
  const points = cutPoints(scenes, silences, duration);

  const asset = await query<{ title: string; year: number | null }>(`SELECT title, release_year AS year FROM media_assets WHERE id = $1`, [a.asset_id]);
  const save = async (p: { provider: "anthropic" | "heuristic"; model: string | null; hash: string; plan: EpisodePlan;
    inputTokens?: number; outputTokens?: number; costCents?: number; fallbackReason?: string | null }): Promise<PlanRow> => {
    const ins = await query<{ id: string }>(
      `INSERT INTO factory_story_analyses (asset_id, analysis_id, provider, model, input_hash, target_episode_seconds, result,
         input_tokens, output_tokens, cost_cents, fallback_reason, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       ON CONFLICT (analysis_id, provider, COALESCE(model, ''), input_hash) DO NOTHING RETURNING id`,
      [a.asset_id, a.id, p.provider, p.model, p.hash, target, JSON.stringify(p.plan), p.inputTokens ?? null,
       p.outputTokens ?? null, p.costCents ?? 0, p.fallbackReason ?? null, opts.userId]
    );
    const id = ins.rows[0]?.id ?? (await query<{ id: string }>(
      `SELECT id FROM factory_story_analyses WHERE analysis_id = $1 AND provider = $2 AND COALESCE(model,'') = COALESCE($3,'') AND input_hash = $4`,
      [a.id, p.provider, p.model, p.hash]
    )).rows[0].id;
    const { rows } = await query<PlanRow>(`SELECT * FROM factory_story_analyses WHERE id = $1`, [id]);
    return rows[0];
  };
  const heuristic = (fallbackReason: string | null) =>
    save({ provider: "heuristic", model: null, hash: hashInput(`heuristic-v${HEURISTIC_PLANNER_VERSION}`, JSON.stringify(points), String(target)), plan: heuristicPlan(points, duration, target), fallbackReason });

  if (opts.provider === "heuristic") return heuristic(null);
  if (!segments.length) {
    if (opts.provider === "anthropic") throw unprocessable("AI planning needs a transcript; run analysis with transcription first", "NO_TRANSCRIPT");
    return heuristic("No transcript, so episodes were cut from scene changes and pauses");
  }

  const prompt = buildPlanPrompt({ title: asset.rows[0]?.title ?? "Untitled", year: asset.rows[0]?.year ?? null, duration, target, points, segments });
  const model = aiConfig().model;
  const hash = hashInput(prompt);
  const cached = await query<PlanRow>(
    `SELECT * FROM factory_story_analyses WHERE analysis_id = $1 AND provider = 'anthropic' AND model = $2 AND input_hash = $3`,
    [a.id, model, hash]
  );
  if (cached.rows[0]) return { ...cached.rows[0], cached: true };

  try {
    const r = await aiPlan(prompt, { assetId: a.asset_id, jobRef: `plan:${a.id}` });
    const plan = sanitizePlan(r.plan, points, duration, target);
    if (!plan.episodes.length) {
      if (opts.provider === "anthropic") throw unprocessable("The AI plan had no usable episode boundaries", "AI_PLAN_UNUSABLE");
      return heuristic("The AI plan had no usable episode boundaries");
    }
    const row = await save({ provider: "anthropic", model: r.model, hash, plan, inputTokens: r.inputTokens, outputTokens: r.outputTokens, costCents: r.costCents });
    if (onAiPlan) await onAiPlan({ model: r.model, costCents: r.costCents });
    return row;
  } catch (err) {
    if (!(err instanceof AiUnavailableError)) throw err;
    if (opts.provider === "anthropic") throw unprocessable(err.message, "AI_UNAVAILABLE");
    return heuristic(`AI planning unavailable: ${err.message}`);
  }
}

// ───────────────────────── series & EDLs ─────────────────────────
export async function sourceDuration(fileId: string): Promise<number> {
  const { rows } = await query<{ duration_seconds: string | null }>(`SELECT duration_seconds FROM media_files WHERE id = $1`, [fileId]);
  const d = Number(rows[0]?.duration_seconds ?? 0);
  if (!d) throw unprocessable("Source duration is unknown; re-run analysis", "NO_DURATION");
  return d;
}

export async function insertEdl(
  c: { query: typeof query }, episodeId: string, clips: unknown, duration: number, source: string, userId: string, note?: string | null
): Promise<string> {
  const { clips: norm, total } = normalizeClips(clips, duration);
  const v = await c.query<{ v: number }>(`SELECT COALESCE(MAX(version),0)+1 AS v FROM editing_decision_lists WHERE episode_id = $1`, [episodeId]);
  const ins = await c.query<{ id: string }>(
    `INSERT INTO editing_decision_lists (episode_id, version, clips, total_seconds, source, note, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [episodeId, v.rows[0].v, JSON.stringify(norm), total, source, note ?? null, userId]
  );
  await c.query(
    `UPDATE micro_episodes SET current_edl_id = $2, status = 'draft', approved_render_id = NULL, updated_at = NOW() WHERE id = $1`,
    [episodeId, ins.rows[0].id]
  );
  return ins.rows[0].id;
}

/** The branding template to use when none is named: the network default, if any. */
export async function defaultBranding(): Promise<string | null> {
  return (await query<{ id: string }>(`SELECT id FROM branding_templates WHERE is_default`)).rows[0]?.id ?? null;
}

/** Create a micro-series with one draft episode (and EDL) per planned episode. */
export async function createSeriesFromPlan(
  planId: string, opts: { title?: string | null; brandingTemplateId?: string | null; userId: string }
): Promise<string> {
  const p = await query<{ id: string; asset_id: string; analysis_id: string; provider: string; target_episode_seconds: number; result: EpisodePlan }>(
    `SELECT id, asset_id, analysis_id, provider, target_episode_seconds, result FROM factory_story_analyses WHERE id = $1`, [planId]
  );
  const plan = p.rows[0];
  if (!plan) throw notFound("Plan not found");
  const an = await query<{ file_id: string }>(`SELECT file_id FROM factory_analyses WHERE id = $1`, [plan.analysis_id]);
  const fileId = an.rows[0].file_id;
  const duration = await sourceDuration(fileId);
  const asset = await query<{ title: string }>(`SELECT title FROM media_assets WHERE id = $1`, [plan.asset_id]);
  const branding = opts.brandingTemplateId ?? (await defaultBranding());
  try {
    return await transaction(async (c) => {
      const s = await c.query<{ id: string }>(
        `INSERT INTO micro_series (asset_id, file_id, story_analysis_id, branding_template_id, title, logline, target_episode_seconds, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
        [plan.asset_id, fileId, plan.id, branding, opts.title ?? plan.result.seriesTitle ?? asset.rows[0]?.title ?? "Untitled series",
         plan.result.logline, plan.target_episode_seconds, opts.userId]
      );
      for (const [i, e] of plan.result.episodes.entries()) {
        const ep = await c.query<{ id: string }>(
          `INSERT INTO micro_episodes (series_id, episode_number, title, synopsis, hook) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
          [s.rows[0].id, i + 1, e.title.slice(0, 300), e.synopsis, e.hook]
        );
        await insertEdl(c, ep.rows[0].id, [{ start: e.start, end: e.end }], duration, plan.provider, opts.userId, "From episode plan");
      }
      return s.rows[0].id;
    });
  } catch (err) {
    if (err instanceof EdlError) throw unprocessable(err.message, "INVALID_EDL");
    throw err;
  }
}

// ───────────────────────── renders ─────────────────────────
export interface EpisodeContext {
  id: string; series_id: string; status: string; current_edl_id: string | null; asset_id: string; file_id: string; branding_template_id: string | null;
}

export async function episodeContext(episodeId: string): Promise<EpisodeContext> {
  const { rows } = await query<EpisodeContext>(
    `SELECT e.id, e.series_id, e.status, e.current_edl_id, s.asset_id, s.file_id, s.branding_template_id
       FROM micro_episodes e JOIN micro_series s ON s.id = e.series_id WHERE e.id = $1`, [episodeId]
  );
  if (!rows[0]) throw notFound("Episode not found");
  return rows[0];
}

/**
 * Queue a render of the episode's current edit with the series' branding (or
 * its collection's, or the default). Refuses while rights block production and
 * while a render of this episode is already queued or running.
 */
export async function queueRender(episodeId: string, userId: string): Promise<string> {
  const ep = await episodeContext(episodeId);
  if (!ep.current_edl_id) throw unprocessable("This episode has no edit yet", "NO_EDL");
  const blockers = await productionBlockers(ep.asset_id);
  if (blockers.length) throw unprocessable("Rights do not allow rendering yet", "RIGHTS_BLOCKED", { blockers });
  const tpl = await query(
    `SELECT name, intro_text, outro_text, intro_seconds::float, outro_seconds::float, background_color, text_color,
            output_width, output_height, burn_captions, normalize_audio, caption_font_size, caption_box
       FROM branding_templates
      WHERE id = COALESCE($1,
                 -- then the series' programming collection, then the default
                 (SELECT pc.branding_template_id FROM micro_series s JOIN programming_collections pc ON pc.id = s.collection_id WHERE s.id = $2),
                 (SELECT id FROM branding_templates WHERE is_default))`,
    [ep.branding_template_id, ep.series_id]
  );
  if (!tpl.rows[0]) throw unprocessable("No branding template is set and there is no default", "NO_BRANDING");
  try {
    const { rows } = await query<{ id: string }>(
      `INSERT INTO render_jobs (episode_id, edl_id, branding, requested_by) VALUES ($1,$2,$3,$4) RETURNING id`,
      [ep.id, ep.current_edl_id, JSON.stringify(tpl.rows[0]), userId]
    );
    await enqueueRender(rows[0].id);
    return rows[0].id;
  } catch (err) {
    if ((err as { code?: string }).code === "23505") throw conflict("A render for this episode is already queued or running", "ALREADY_RENDERING");
    throw err;
  }
}

// ───────────────────────── review ─────────────────────────
/**
 * Approve a rendered episode for distribution: its latest completed render
 * must match the current edit and the asset's rights must be fully cleared
 * (assertPublishable). Returns the approved render's id.
 */
export async function approveEpisode(episodeId: string, userId: string, note?: string | null): Promise<string> {
  const ep = await episodeContext(episodeId);
  if (ep.status !== "rendered") throw unprocessable("Only a rendered episode can be approved", "NOT_RENDERED");
  const r = await query<{ id: string; edl_id: string }>(
    `SELECT id, edl_id FROM render_jobs WHERE episode_id = $1 AND status = 'completed' ORDER BY finished_at DESC LIMIT 1`, [ep.id]
  );
  if (!r.rows[0] || r.rows[0].edl_id !== ep.current_edl_id) throw unprocessable("The latest render doesn't match the current edit; render again", "RENDER_OUTDATED");
  try {
    await assertPublishable(ep.asset_id);
  } catch (err) {
    if (err instanceof NotPublishableError) throw unprocessable("Rights are not cleared for distribution", "RIGHTS_BLOCKED", { blockers: err.reasons });
    throw err;
  }
  await query(
    `UPDATE micro_episodes SET status = 'approved', approved_render_id = $2, reviewed_by = $3, reviewed_at = NOW(), review_note = $4, updated_at = NOW() WHERE id = $1`,
    [ep.id, r.rows[0].id, userId, note?.trim() || null]
  );
  return r.rows[0].id;
}

export interface BulkResult<T = Record<string, unknown>> {
  done: Array<{ episodeId: string; episodeNumber: number } & T>;
  skipped: Array<{ episodeId: string; episodeNumber: number; code: string; reason: string }>;
}

const codeOf = (err: unknown): string => (err instanceof AppError ? err.code ?? "ERROR" : "ERROR");

/**
 * Queue a render for every episode of the series that has an edit and is not
 * already approved, rendering or rendered against its current edit. An error
 * on one episode skips it and goes on, except a rights block, which would
 * fail every episode the same way.
 */
export async function renderAll(seriesId: string, userId: string): Promise<BulkResult<{ renderJobId: string }>> {
  const { rows } = await query<{ id: string; episode_number: number; status: string; current_edl_id: string | null; fresh: boolean }>(
    `SELECT e.id, e.episode_number, e.status, e.current_edl_id,
            EXISTS (SELECT 1 FROM render_jobs r WHERE r.episode_id = e.id AND r.edl_id = e.current_edl_id
                       AND r.status IN ('queued','running','completed')) AS fresh
       FROM micro_episodes e WHERE e.series_id = $1 ORDER BY e.episode_number`, [seriesId]
  );
  const out: BulkResult<{ renderJobId: string }> = { done: [], skipped: [] };
  for (const e of rows) {
    const skip = (code: string, reason: string) => out.skipped.push({ episodeId: e.id, episodeNumber: e.episode_number, code, reason });
    if (e.status === "approved") { skip("APPROVED", "Already approved"); continue; }
    if (!e.current_edl_id) { skip("NO_EDL", "No edit yet"); continue; }
    if (e.fresh) { skip("UP_TO_DATE", "Already rendered (or rendering) against the current edit"); continue; }
    try {
      out.done.push({ episodeId: e.id, episodeNumber: e.episode_number, renderJobId: await queueRender(e.id, userId) });
    } catch (err) {
      if (!(err instanceof AppError)) throw err;
      skip(codeOf(err), err.message);
      if (err.code === "RIGHTS_BLOCKED" || err.code === "NO_BRANDING") break;
    }
  }
  return out;
}

/**
 * Approve every rendered episode of the series whose render matches its edit.
 * Rights are checked once; a block stops before any episode changes.
 */
export async function approveAll(seriesId: string, userId: string, note?: string | null): Promise<BulkResult<{ renderJobId: string }>> {
  const s = await query<{ asset_id: string }>(`SELECT asset_id FROM micro_series WHERE id = $1`, [seriesId]);
  if (!s.rows[0]) throw notFound("Series not found");
  try {
    await assertPublishable(s.rows[0].asset_id);
  } catch (err) {
    if (err instanceof NotPublishableError) throw unprocessable("Rights are not cleared for distribution", "RIGHTS_BLOCKED", { blockers: err.reasons });
    throw err;
  }
  const { rows } = await query<{ id: string; episode_number: number; status: string }>(
    `SELECT id, episode_number, status FROM micro_episodes WHERE series_id = $1 ORDER BY episode_number`, [seriesId]
  );
  const out: BulkResult<{ renderJobId: string }> = { done: [], skipped: [] };
  for (const e of rows) {
    if (e.status === "approved") { out.skipped.push({ episodeId: e.id, episodeNumber: e.episode_number, code: "APPROVED", reason: "Already approved" }); continue; }
    if (e.status !== "rendered") { out.skipped.push({ episodeId: e.id, episodeNumber: e.episode_number, code: "NOT_RENDERED", reason: `Episode is ${e.status}` }); continue; }
    try {
      out.done.push({ episodeId: e.id, episodeNumber: e.episode_number, renderJobId: await approveEpisode(e.id, userId, note) });
    } catch (err) {
      if (!(err instanceof AppError)) throw err;
      out.skipped.push({ episodeId: e.id, episodeNumber: e.episode_number, code: codeOf(err), reason: err.message });
    }
  }
  return out;
}

/** Mark the series approved once every episode is; false when some are not. */
export async function approveSeriesIfComplete(seriesId: string): Promise<boolean> {
  const { rows } = await query<{ total: number; open: number }>(
    `SELECT COUNT(*)::int total, COUNT(*) FILTER (WHERE status <> 'approved')::int open FROM micro_episodes WHERE series_id = $1`, [seriesId]
  );
  if (!rows[0]?.total || rows[0].open) return false;
  await query(`UPDATE micro_series SET status = 'approved', updated_at = NOW() WHERE id = $1 AND status <> 'archived'`, [seriesId]);
  return true;
}
