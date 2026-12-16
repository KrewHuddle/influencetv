/**
 * Media Factory production worker (Phase 2): analysis and episode renders.
 *
 *   factory-analysis → scenes (ffmpeg scdet) → silences → transcript (whisper.cpp, if configured)
 *   factory-render   → rights gate → captions from the transcript → ffmpeg render
 *                      → stored render + SRT/VTT (media_files) → episode "rendered"
 *
 * Run inside workers/index.ts (FACTORY_PRODUCTION_WORKER=true) or standalone:
 *   pnpm --filter @apex/api worker:factory-production
 */
import { mkdir, rm, writeFile } from "fs/promises";
import { join } from "path";
import { Worker, type Job } from "bullmq";
import { bullConnection } from "../config/redis";
import {
  FACTORY_ANALYSIS_QUEUE, FACTORY_PIPELINE_QUEUE, FACTORY_PUBLISH_QUEUE, FACTORY_RENDER_QUEUE, enqueueAnalysis, enqueuePublish, enqueueRender,
  type FactoryAnalysisJob, type FactoryPipelineJob, type FactoryPublishJob, type FactoryRenderJob,
} from "../config/queue";
import { query, transaction } from "../config/database";
import { logger } from "../config/logger";
import {
  captionKey, factoryStorage, localCopyOf, putFile, renderKey, type StorageDriver,
} from "../services/factory/storage";
import { hashFile, probe } from "../services/factory/media";
import {
  detectScenes, detectSilences, ffmpegCaps, transcribe, whisperUnavailableReason, type TranscriptSegment,
} from "../services/factory/analysis";
import { cuesForClips, toSrt, toVtt, type Clip } from "../services/factory/edl";
import { buildRenderPlan, runRender, type BrandingSnapshot } from "../services/factory/render";
import { productionBlockers } from "../services/factory/copyright";
import { failPublish, runPublishJob } from "../services/factory/publish";
import { recoverRuns, tick as tickPipeline } from "../services/factory/pipeline";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface SourceFileRow {
  id: string; asset_id: string; storage_driver: StorageDriver; storage_key: string;
  duration_seconds: string | null; audio_codec: string | null; container: string | null;
}

async function sourceFile(fileId: string): Promise<SourceFileRow> {
  const { rows } = await query<SourceFileRow>(
    `SELECT id, asset_id, storage_driver, storage_key, duration_seconds, audio_codec, container FROM media_files WHERE id = $1`,
    [fileId]
  );
  if (!rows[0]) throw new Error("Source file no longer exists");
  return rows[0];
}

function update(table: "factory_analyses" | "render_jobs", id: string, fields: Record<string, unknown>) {
  const keys = Object.keys(fields);
  const sets = keys.map((k, i) => `${k} = $${i + 2}`).join(", ");
  return query(`UPDATE ${table} SET ${sets} WHERE id = $1`, [id, ...keys.map((k) => fields[k])]);
}

/** Throttled progress writer (DB + BullMQ). */
function progressWriter(table: "factory_analyses" | "render_jobs", id: string, job: Job) {
  let last = -1;
  return async (pct: number) => {
    const p = Math.max(0, Math.min(100, Math.round(pct)));
    if (p - last < 2 && p !== 100) return;
    last = p;
    await update(table, id, { progress: p }).catch(() => undefined);
    await job.updateProgress(p).catch(() => undefined);
  };
}

// ───────────────────────── analysis ─────────────────────────
async function analyze(job: Job<FactoryAnalysisJob>): Promise<void> {
  const id = job.data.analysisId;
  if (!UUID_RE.test(id)) throw new Error("Invalid analysis id");
  const { rows } = await query<{ file_id: string; asset_id: string; scene_threshold: string; transcribe: boolean; status: string }>(
    `SELECT file_id, asset_id, scene_threshold, transcribe, status FROM factory_analyses WHERE id = $1`, [id]
  );
  const a = rows[0];
  if (!a || a.status === "completed") return;
  const file = await sourceFile(a.file_id);
  const stages: Record<string, string> = { scenes: "pending", silences: "pending", transcript: a.transcribe ? "pending" : "skipped: not requested" };
  await update("factory_analyses", id, { status: "running", started_at: new Date(), error: null, progress: 0, stages: JSON.stringify(stages) });
  const progress = progressWriter("factory_analyses", id, job);

  await mkdir(factoryStorage.workDir, { recursive: true });
  const workCopy = join(factoryStorage.workDir, `${id}.src`);
  const path = await localCopyOf(file.storage_driver, file.storage_key, workCopy);
  try {
    let duration = Number(file.duration_seconds ?? 0);
    let hasAudio = !!file.audio_codec;
    if (!duration) {
      const pr = await probe(path);
      duration = pr.durationSeconds ?? 0;
      hasAudio = !!pr.audioCodec;
    }

    const scenes = await detectScenes(path, duration, Number(a.scene_threshold), (f) => void progress(f * 45));
    await transaction(async (c) => {
      await c.query(`DELETE FROM factory_scenes WHERE analysis_id = $1`, [id]);
      for (let i = 0; i < scenes.length; i += 500) {
        const chunk = scenes.slice(i, i + 500);
        const vals = chunk.map((_, j) => `($1, $${j * 4 + 2}, $${j * 4 + 3}, $${j * 4 + 4}, $${j * 4 + 5})`).join(",");
        await c.query(
          `INSERT INTO factory_scenes (analysis_id, idx, start_seconds, end_seconds, cut_score) VALUES ${vals}`,
          [id, ...chunk.flatMap((s) => [s.idx, s.start, s.end, s.cutScore])]
        );
      }
    });
    stages.scenes = "done";
    await progress(45);

    const silences = hasAudio ? await detectSilences(path) : [];
    stages.silences = hasAudio ? "done" : "skipped: no audio track";
    await update("factory_analyses", id, { stages: JSON.stringify(stages), silences: JSON.stringify(silences.map((s) => [s.start, s.end])) });
    await progress(55);

    let transcriptId: string | null = null;
    if (a.transcribe) {
      const why = await whisperUnavailableReason();
      if (why) stages.transcript = `skipped: ${why}`;
      else if (!hasAudio) stages.transcript = "skipped: no audio track";
      else {
        const t = await transcribe(path, factoryStorage.workDir, id, hasAudio);
        transcriptId = await transaction(async (c) => {
          const ins = await c.query<{ id: string }>(
            `INSERT INTO factory_transcripts (asset_id, file_id, provider, model, language, full_text, segment_count)
             VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
            [a.asset_id, a.file_id, t.provider, t.model, t.language, t.segments.map((s) => s.text).join(" "), t.segments.length]
          );
          const tid = ins.rows[0].id;
          for (let i = 0; i < t.segments.length; i += 500) {
            const chunk = t.segments.slice(i, i + 500);
            const vals = chunk.map((_, j) => `($1, $${j * 4 + 2}, $${j * 4 + 3}, $${j * 4 + 4}, $${j * 4 + 5})`).join(",");
            await c.query(
              `INSERT INTO factory_transcript_segments (transcript_id, idx, start_seconds, end_seconds, text) VALUES ${vals}`,
              [tid, ...chunk.flatMap((s) => [s.idx, s.start, s.end, s.text])]
            );
          }
          return tid;
        });
        stages.transcript = "done";
      }
    }
    await update("factory_analyses", id, {
      status: "completed", progress: 100, finished_at: new Date(), duration_seconds: duration,
      scene_count: scenes.length, transcript_id: transcriptId, stages: JSON.stringify(stages),
    });
    await job.updateProgress(100);
  } finally {
    if (path === workCopy) await rm(workCopy, { force: true });
  }
}

// ───────────────────────── render ─────────────────────────
interface RenderRow {
  id: string; status: string; episode_id: string; edl_id: string; branding: BrandingSnapshot; attempts: number;
  clips: Clip[]; episode_title: string; episode_number: number; series_title: string;
  asset_id: string; file_id: string;
}

class Cancelled extends Error {}

async function render(job: Job<FactoryRenderJob>): Promise<void> {
  const id = job.data.renderJobId;
  if (!UUID_RE.test(id)) throw new Error("Invalid render job id");
  const { rows } = await query<RenderRow>(
    `SELECT r.id, r.status, r.episode_id, r.edl_id, r.branding, r.attempts, d.clips,
            e.title AS episode_title, e.episode_number, s.title AS series_title, s.asset_id, s.file_id
       FROM render_jobs r
       JOIN editing_decision_lists d ON d.id = r.edl_id
       JOIN micro_episodes e ON e.id = r.episode_id
       JOIN micro_series s ON s.id = e.series_id
      WHERE r.id = $1`, [id]
  );
  const r = rows[0];
  if (!r || r.status === "cancelled" || r.status === "completed") return;

  const blockers = await productionBlockers(r.asset_id);
  if (blockers.length) throw new Error(`Rights do not allow rendering: ${blockers.join("; ")}`);

  await update("render_jobs", id, { status: "running", started_at: new Date(), error: null, progress: 0, attempts: r.attempts + 1 });
  await query(`UPDATE micro_episodes SET status = 'rendering', updated_at = NOW() WHERE id = $1`, [r.episode_id]);
  const progress = progressWriter("render_jobs", id, job);

  const signal = { aborted: false };
  const cancelPoll = setInterval(() => {
    void query<{ status: string }>(`SELECT status FROM render_jobs WHERE id = $1`, [id])
      .then(({ rows: s }) => { if (!s[0] || s[0].status === "cancelled") signal.aborted = true; })
      .catch(() => undefined);
  }, 3000);

  await mkdir(factoryStorage.workDir, { recursive: true });
  const file = await sourceFile(r.file_id);
  const workCopy = join(factoryStorage.workDir, `${id}.src`);
  const out = join(factoryStorage.workDir, `${id}.mp4`);
  const srt = join(factoryStorage.workDir, `${id}.srt`);
  const vtt = join(factoryStorage.workDir, `${id}.vtt`);
  const temp = [out, srt, vtt, join(factoryStorage.workDir, `${id}.intro.txt`), join(factoryStorage.workDir, `${id}.outro.txt`)];
  const path = await localCopyOf(file.storage_driver, file.storage_key, workCopy);
  try {
    // Captions from the newest transcript of this file, if any.
    const tr = await query<{ id: string }>(
      `SELECT id FROM factory_transcripts WHERE file_id = $1 ORDER BY created_at DESC LIMIT 1`, [r.file_id]
    );
    let srtPath: string | null = null;
    let cueCount = 0;
    if (tr.rows[0]) {
      const segs = await query<{ idx: number; start_seconds: string; end_seconds: string; text: string }>(
        `SELECT idx, start_seconds, end_seconds, text FROM factory_transcript_segments WHERE transcript_id = $1 ORDER BY idx`,
        [tr.rows[0].id]
      );
      const segments: TranscriptSegment[] = segs.rows.map((s) => ({ idx: s.idx, start: Number(s.start_seconds), end: Number(s.end_seconds), text: s.text }));
      const cues = cuesForClips(segments, r.clips, Number(r.branding.intro_seconds));
      cueCount = cues.length;
      if (cues.length) {
        await writeFile(srt, toSrt(cues), "utf8");
        await writeFile(vtt, toVtt(cues), "utf8");
        srtPath = srt;
      }
    }

    const caps = await ffmpegCaps();
    const introText = r.branding.intro_text ? `${r.branding.intro_text}\n${r.series_title}` : r.series_title;
    const outroText = r.branding.outro_text ?? null;
    const plan = await buildRenderPlan({
      source: path, hasAudio: !!file.audio_codec, clips: r.clips, branding: r.branding, caps,
      workDir: factoryStorage.workDir, jobId: id, introText: `${introText}\nEpisode ${r.episode_number}: ${r.episode_title}`,
      outroText, srtPath, output: out,
    });
    if (!tr.rows[0]) plan.warnings.push("No transcript for this source, so no caption files were produced.");
    await update("render_jobs", id, { warnings: JSON.stringify(plan.warnings) });

    try {
      await runRender(plan.args, plan.totalSeconds, (f) => void progress(f * 95), signal);
    } catch (err) {
      if (signal.aborted) throw new Cancelled();
      throw err;
    }

    const h = await hashFile(out);
    const pr = await probe(out);
    const driver = factoryStorage.driver;
    const key = renderKey(r.episode_id, id);
    await putFile(driver, key, out, "video/mp4");
    const ids = await transaction(async (c) => {
      const ins = await c.query<{ id: string }>(
        `INSERT INTO media_files (asset_id, role, storage_driver, storage_key, sha256, size_bytes, mime_type, container,
           video_codec, audio_codec, width, height, frame_rate, duration_seconds, probe)
         VALUES ($1,'render',$2,$3,$4,$5,'video/mp4',$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
        [r.asset_id, driver, key, h.sha256, h.size, pr.container, pr.videoCodec, pr.audioCodec, pr.width, pr.height,
         pr.frameRate, pr.durationSeconds, JSON.stringify(pr.raw)]
      );
      const result: { out: string; srt: string | null; vtt: string | null } = { out: ins.rows[0].id, srt: null, vtt: null };
      return result;
    });
    if (srtPath) {
      for (const [ext, p] of [["srt", srt], ["vtt", vtt]] as const) {
        const ch = await hashFile(p);
        const ck = captionKey(r.episode_id, id, ext);
        await putFile(driver, ck, p, ext === "srt" ? "application/x-subrip" : "text/vtt");
        const ins = await query<{ id: string }>(
          `INSERT INTO media_files (asset_id, role, storage_driver, storage_key, sha256, size_bytes, mime_type, container)
           VALUES ($1,'subtitle',$2,$3,$4,$5,$6,$7) RETURNING id`,
          [r.asset_id, driver, ck, ch.sha256, ch.size, ext === "srt" ? "application/x-subrip" : "text/vtt", ext]
        );
        ids[ext] = ins.rows[0].id;
      }
    }
    await update("render_jobs", id, {
      status: "completed", progress: 100, finished_at: new Date(),
      output_file_id: ids.out, srt_file_id: ids.srt, vtt_file_id: ids.vtt,
    });
    await query(
      `UPDATE micro_episodes SET status = 'rendered', approved_render_id = NULL, updated_at = NOW() WHERE id = $1`, [r.episode_id]
    );
    await query(
      `INSERT INTO processing_costs (category, provider, asset_id, job_ref, quantity, unit, cost_cents, is_estimate)
       VALUES ('compute', 'ffmpeg-local', $1, $2, $3, 'render_seconds', 0, true)`,
      [r.asset_id, `render:${id}`, plan.totalSeconds.toFixed(3)]
    );
    logger.info({ renderJobId: id, seconds: plan.totalSeconds, cues: cueCount }, "Factory render completed");
  } finally {
    clearInterval(cancelPoll);
    for (const t of temp) await rm(t, { force: true });
    if (path === workCopy) await rm(workCopy, { force: true });
  }
}

// ───────────────────────── workers ─────────────────────────
export function startFactoryProductionWorkers(): Worker[] {
  const analysisWorker = new Worker<FactoryAnalysisJob>(
    FACTORY_ANALYSIS_QUEUE,
    async (job) => {
      try {
        await analyze(job);
      } catch (err) {
        const final = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
        if (UUID_RE.test(job.data.analysisId)) {
          await update("factory_analyses", job.data.analysisId, {
            status: final ? "failed" : "queued", error: ((err as Error).message ?? String(err)).slice(0, 1000),
            ...(final ? { finished_at: new Date() } : {}),
          });
        }
        throw err;
      }
    },
    { connection: bullConnection, concurrency: Math.max(1, Number(process.env.FACTORY_ANALYSIS_CONCURRENCY ?? 1)), lockDuration: 300_000 }
  );

  const renderWorker = new Worker<FactoryRenderJob>(
    FACTORY_RENDER_QUEUE,
    async (job) => {
      try {
        await render(job);
      } catch (err) {
        const id = job.data.renderJobId;
        if (!UUID_RE.test(id)) throw err;
        if (err instanceof Cancelled) {
          await query(
            `UPDATE micro_episodes SET status = 'draft', updated_at = NOW()
              WHERE id = (SELECT episode_id FROM render_jobs WHERE id = $1) AND status = 'rendering'`, [id]
          );
          return;
        }
        const rightsBlocked = /^Rights do not allow rendering/.test((err as Error).message);
        const final = rightsBlocked || job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
        await update("render_jobs", id, {
          status: final ? "failed" : "queued", error: ((err as Error).message ?? String(err)).slice(0, 1000),
          ...(final ? { finished_at: new Date() } : {}),
        });
        if (final) {
          await query(
            `UPDATE micro_episodes SET status = 'draft', updated_at = NOW()
              WHERE id = (SELECT episode_id FROM render_jobs WHERE id = $1) AND status = 'rendering'`, [id]
          );
        }
        if (rightsBlocked) return; // retrying can't help
        throw err;
      }
    },
    { connection: bullConnection, concurrency: Math.max(1, Number(process.env.FACTORY_RENDER_CONCURRENCY ?? 1)), lockDuration: 300_000 }
  );

  // Phase 3: copy an approved render to the uploads bucket and start the transcode.
  const publishWorker = new Worker<FactoryPublishJob>(
    FACTORY_PUBLISH_QUEUE,
    async (job) => {
      try {
        const outcome = await runPublishJob(job.data);
        logger.info({ videoId: job.data.videoId, outcome }, "Factory publish job done");
      } catch (err) {
        const final = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
        if (final && UUID_RE.test(job.data.videoId)) await failPublish(job.data.videoId, `Publishing failed: ${(err as Error).message}`);
        throw err;
      }
    },
    { connection: bullConnection, concurrency: 2, lockDuration: 300_000 }
  );
  publishWorker.on("failed", (job, err) => logger.warn({ id: job?.data.videoId, err: err.message }, "Factory publish failed"));

  analysisWorker.on("failed", (job, err) => logger.warn({ id: job?.data.analysisId, err: err.message }, "Factory analysis failed"));
  renderWorker.on("failed", (job, err) => logger.warn({ id: job?.data.renderJobId, err: err.message }, "Factory render failed"));

  // Recovery: work the database says is pending but BullMQ may have lost.
  void (async () => {
    const a = await query<{ id: string }>(`SELECT id FROM factory_analyses WHERE status IN ('queued','running')`);
    for (const row of a.rows) await enqueueAnalysis(row.id).catch(() => undefined);
    const r = await query<{ id: string; attempts: number }>(`SELECT id, attempts FROM render_jobs WHERE status IN ('queued','running')`);
    for (const row of r.rows) await enqueueRender(row.id, row.attempts).catch(() => undefined);
    // A publish whose job was lost: the video still waits for its upload.
    const p = await query<{ id: string; render_id: string; creator_id: string }>(
      `SELECT v.id, e.approved_render_id AS render_id, v.creator_id FROM videos v
         JOIN micro_episodes e ON e.id = v.factory_episode_id
        WHERE v.status = 'uploading' AND e.approved_render_id IS NOT NULL
          AND v.s3_original_key = 'factory/' || v.id || '/' || e.approved_render_id || '.mp4'
          AND v.updated_at < NOW() - INTERVAL '10 minutes'`
    );
    for (const row of p.rows) await enqueuePublish({ videoId: row.id, renderJobId: row.render_id, userId: row.creator_id }, Date.now()).catch(() => undefined);
    if (a.rows.length + r.rows.length + p.rows.length) logger.info({ analyses: a.rows.length, renders: r.rows.length, publishes: p.rows.length }, "Factory production work re-queued after start");
  })().catch((err) => logger.warn({ err: (err as Error).message }, "Factory production recovery sweep failed"));

  // Batch pipeline runs: one tick advances a run one step and schedules the next.
  const pipelineWorker = new Worker<FactoryPipelineJob>(
    FACTORY_PIPELINE_QUEUE,
    async (job) => {
      const out = await tickPipeline(job.data.runId);
      if (out) logger.info({ runId: job.data.runId, status: out.status, step: out.step }, "Factory pipeline tick");
    },
    { connection: bullConnection, concurrency: 1, lockDuration: 300_000 }
  );
  pipelineWorker.on("failed", (job, err) => logger.warn({ id: job?.data.runId, err: err.message }, "Factory pipeline tick failed"));
  void recoverRuns().catch((err) => logger.warn({ err: (err as Error).message }, "Factory pipeline recovery failed"));

  logger.info("Factory production workers running (analysis, render, publish, pipeline)");
  return [analysisWorker, renderWorker, publishWorker, pipelineWorker];
}

// Standalone mode
if (require.main === module) {
  void import("../config/database").then(async ({ assertDbConnection }) => {
    await assertDbConnection();
    startFactoryProductionWorkers();
  });
}
