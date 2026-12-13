/**
 * Media Factory download worker.
 *
 * For each acquisition job:
 *   re-read the item from the source → pick the named file from the source's
 *   own manifest (never a URL from the browser) → SSRF-guarded download to a
 *   .part file (resumable with Range) → MD5 vs source manifest → SHA-256 →
 *   dedupe by SHA-256 → ffprobe (must contain video) → store original
 *   (never overwritten) → thumbnail → database.
 *
 * Pause / cancel are read from the database every few seconds while downloading.
 * Run inside workers/index.ts (FACTORY_WORKER=true) or standalone:
 *   pnpm --filter @apex/api worker:factory
 */
import { createWriteStream } from "fs";
import { mkdir, rm, stat } from "fs/promises";
import { extname, join } from "path";
import { Worker, type Job } from "bullmq";
import { bullConnection } from "../config/redis";
import { FACTORY_ACQUISITION_QUEUE, enqueueAcquisition, type FactoryAcquisitionJob } from "../config/queue";
import { query } from "../config/database";
import { logger } from "../config/logger";
import { loadSource, recordSourceError } from "../services/factory/sources";
import { safeRequest } from "../services/factory/safeFetch";
import { factoryStorage, originalKey, putFile, thumbnailKey, type StorageDriver } from "../services/factory/storage";
import { hashFile, mimeFor, probe, thumbnail } from "../services/factory/media";

const CHECK_EVERY_MS = 3000;

interface JobRow {
  id: string; asset_id: string; source_filename: string; expected_size_bytes: string | null;
  expected_md5: string | null; storage_driver: StorageDriver; status: string; attempts: number;
  source_identifier: string; source_slug: string; runtime_seconds: number | null;
}

class StopSignal extends Error {
  constructor(readonly kind: "paused" | "cancelled") { super(kind); }
}

async function setJob(id: string, fields: Record<string, unknown>): Promise<void> {
  const keys = Object.keys(fields);
  const sets = keys.map((k, i) => `${k} = $${i + 2}`).join(", ");
  await query(`UPDATE acquisition_jobs SET ${sets}, updated_at = NOW() WHERE id = $1`, [id, ...keys.map((k) => fields[k])]);
}

async function currentStatus(id: string): Promise<string> {
  const { rows } = await query<{ status: string }>(`SELECT status FROM acquisition_jobs WHERE id = $1`, [id]);
  return rows[0]?.status ?? "cancelled";
}

/** Bytes downloaded by completed jobs today, for the daily cap. */
async function downloadedTodayBytes(): Promise<number> {
  const { rows } = await query<{ b: string | null }>(
    `SELECT COALESCE(SUM(bytes_downloaded),0)::text AS b FROM acquisition_jobs WHERE finished_at >= date_trunc('day', NOW())`
  );
  return Number(rows[0]?.b ?? 0);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function acquire(job: Job<FactoryAcquisitionJob>): Promise<void> {
  const id = job.data.acquisitionJobId;
  if (!UUID_RE.test(id)) throw new Error("Invalid acquisition job id");
  const { rows } = await query<JobRow>(
    `SELECT j.*, a.source_identifier, s.slug AS source_slug, a.runtime_seconds
       FROM acquisition_jobs j JOIN media_assets a ON a.id = j.asset_id JOIN media_sources s ON s.id = a.source_id
      WHERE j.id = $1`,
    [id]
  );
  const row = rows[0];
  if (!row) return;
  if (!["queued", "scheduled", "downloading", "verifying", "processing"].includes(row.status)) return; // paused/cancelled/done

  const settings = (await query<{ max_download_gb_per_day: number; storage_limit_gb: number }>(
    `SELECT max_download_gb_per_day, storage_limit_gb FROM factory_settings LIMIT 1`
  )).rows[0];
  const expected = row.expected_size_bytes ? Number(row.expected_size_bytes) : 0;
  if (settings && (await downloadedTodayBytes()) + expected > settings.max_download_gb_per_day * 1024 ** 3) {
    // Over today's cap: push to tomorrow instead of failing.
    const tomorrow = new Date(); tomorrow.setUTCHours(24, 5, 0, 0);
    await setJob(id, { status: "scheduled", scheduled_for: tomorrow, error: "Daily download limit reached; rescheduled" });
    await enqueueAcquisition(id, { delayMs: tomorrow.getTime() - Date.now(), attempt: row.attempts + 1 });
    return;
  }
  if (settings) {
    const used = await query<{ b: string }>(`SELECT COALESCE(SUM(size_bytes),0)::text AS b FROM media_files`);
    if (Number(used.rows[0].b) + expected > settings.storage_limit_gb * 1024 ** 3) {
      await setJob(id, { status: "paused", error: "Storage limit reached. Raise it in Factory settings, then resume." });
      return;
    }
  }

  await setJob(id, { status: "downloading", started_at: new Date(), attempts: row.attempts + 1, error: null });
  await query(`UPDATE media_assets SET status = 'downloading', updated_at = NOW() WHERE id = $1 AND status IN ('discovered','queued','failed')`, [row.asset_id]);

  // Resolve the file from the source's live manifest.
  const { cfg, adapter } = await loadSource(row.source_slug);
  const item = await adapter.getItem(cfg, row.source_identifier);
  const file = item.files.find((f) => f.name === row.source_filename);
  if (!file) throw new Error(`File "${row.source_filename}" is no longer listed by the source`);
  if (!file.isVideo) throw new Error("Selected file is not a video");

  await mkdir(factoryStorage.workDir, { recursive: true });
  const part = join(factoryStorage.workDir, `${id}.part`);
  let have = 0;
  try { have = (await stat(part)).size; } catch { have = 0; }

  const res = await safeRequest({
    url: file.downloadUrl,
    allowedHosts: cfg.allowedHosts,
    timeoutMs: 60_000,
    headers: have > 0 ? { Range: `bytes=${have}-` } : {},
  });
  if (res.status === 416) { res.stream.resume(); have = file.sizeBytes ?? have; }
  else if (res.status === 200 && have > 0) { have = 0; } // server ignored Range: start over
  else if (res.status !== 200 && res.status !== 206) {
    res.stream.resume();
    throw new Error(`Source returned HTTP ${res.status} for the file`);
  }
  const total = file.sizeBytes ?? Number(res.headers["content-length"] ?? 0) + have;

  if (res.status !== 416) {
    const out = createWriteStream(part, { flags: have > 0 ? "a" : "w" });
    let got = have;
    let lastCheck = Date.now();
    try {
      await new Promise<void>((resolve, reject) => {
        res.stream.on("data", (chunk: Buffer) => {
          got += chunk.length;
          if (!out.write(chunk)) { res.stream.pause(); out.once("drain", () => res.stream.resume()); }
          if (Date.now() - lastCheck > CHECK_EVERY_MS) {
            lastCheck = Date.now();
            const pct = total ? Math.min(99, (got / total) * 100) : 0;
            void job.updateProgress(Math.round(pct));
            void setJob(id, { bytes_downloaded: got, progress_pct: pct.toFixed(2) });
            void currentStatus(id).then((s) => {
              if (s === "paused" || s === "cancelled") res.stream.destroy(new StopSignal(s));
            });
          }
        });
        res.stream.on("end", resolve);
        res.stream.on("error", reject);
        out.on("error", reject);
      });
    } finally {
      await new Promise<void>((r) => out.end(r));
    }
  }

  // Verify
  await setJob(id, { status: "verifying", progress_pct: 99 });
  const h = await hashFile(part);
  if (file.sizeBytes && h.size !== file.sizeBytes) throw new Error(`Size mismatch: got ${h.size}, source lists ${file.sizeBytes}`);
  if (file.md5 && h.md5 !== file.md5) {
    await rm(part, { force: true });
    throw new Error("MD5 checksum does not match the source manifest; file discarded");
  }

  // Dedupe
  const dup = await query<{ id: string; asset_id: string }>(
    `SELECT id, asset_id FROM media_files WHERE sha256 = $1 AND role = 'original'`,
    [h.sha256]
  );
  if (dup.rows[0]) {
    await rm(part, { force: true });
    await setJob(id, { status: "duplicate", result_file_id: dup.rows[0].id, bytes_downloaded: h.size, progress_pct: 100, finished_at: new Date(),
      error: dup.rows[0].asset_id === row.asset_id ? null : `Same file already stored for asset ${dup.rows[0].asset_id}` });
    if (dup.rows[0].asset_id === row.asset_id) {
      await query(`UPDATE media_assets SET status = 'acquired', updated_at = NOW() WHERE id = $1`, [row.asset_id]);
    }
    return;
  }

  // Probe
  await setJob(id, { status: "processing" });
  const p = await probe(part);
  if (!p.hasVideo) {
    await rm(part, { force: true });
    throw new Error("Downloaded file has no video stream");
  }

  const ext = extname(file.name).slice(1) || "mp4";
  const key = originalKey(row.asset_id, h.sha256, ext);
  await putFile(row.storage_driver, key, part, mimeFor(ext));

  const inserted = await query<{ id: string }>(
    `INSERT INTO media_files (asset_id, role, source_filename, source_download_url, source_format, source_md5,
       storage_driver, storage_key, sha256, size_bytes, mime_type, container, video_codec, audio_codec,
       width, height, frame_rate, duration_seconds, probe)
     VALUES ($1,'original',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING id`,
    [row.asset_id, file.name, file.downloadUrl, file.format, file.md5, row.storage_driver, key, h.sha256, h.size,
     mimeFor(ext), p.container, p.videoCodec, p.audioCodec, p.width, p.height, p.frameRate, p.durationSeconds, JSON.stringify(p.raw)]
  );
  const fileId = inserted.rows[0].id;

  // Thumbnail (best effort)
  try {
    const thumbPath = join(factoryStorage.workDir, `${id}.jpg`);
    await thumbnail(part, (p.durationSeconds ?? 60) * 0.1, thumbPath);
    const th = await hashFile(thumbPath);
    const tKey = thumbnailKey(row.asset_id, fileId);
    await putFile(row.storage_driver, tKey, thumbPath, "image/jpeg");
    await query(
      `INSERT INTO media_files (asset_id, role, storage_driver, storage_key, sha256, size_bytes, mime_type, width)
       VALUES ($1,'thumbnail',$2,$3,$4,$5,'image/jpeg',640)`,
      [row.asset_id, row.storage_driver, tKey, th.sha256, th.size]
    );
    await rm(thumbPath, { force: true });
  } catch (err) {
    logger.warn({ err: (err as Error).message, id }, "Factory thumbnail failed");
  }

  await rm(part, { force: true });
  await setJob(id, { status: "completed", result_file_id: fileId, bytes_downloaded: h.size, progress_pct: 100, finished_at: new Date() });
  await query(
    `UPDATE media_assets SET status = 'acquired',
       runtime_seconds = COALESCE(runtime_seconds, $2::int),
       est_micro_episodes = COALESCE(est_micro_episodes, GREATEST(1, ROUND($2::numeric * 0.85 / 300))::int),
       updated_at = NOW() WHERE id = $1`,
    [row.asset_id, p.durationSeconds ? Math.round(p.durationSeconds) : null]
  );
  await query(
    `INSERT INTO processing_costs (category, provider, asset_id, job_ref, quantity, unit, cost_cents, is_estimate)
     VALUES ('bandwidth', $1, $2, $3, $4, 'GB', 0, false)`,
    [row.source_slug, row.asset_id, id, (h.size / 1024 ** 3).toFixed(4)]
  );
  await job.updateProgress(100);
}

export function startFactoryAcquisitionWorker(concurrency?: number): Worker<FactoryAcquisitionJob> {
  const n = concurrency ?? Number(process.env.FACTORY_DOWNLOAD_CONCURRENCY ?? 2);
  const worker = new Worker<FactoryAcquisitionJob>(
    FACTORY_ACQUISITION_QUEUE,
    async (job) => {
      try {
        await acquire(job);
      } catch (err) {
        if (err instanceof StopSignal) {
          if (err.kind === "cancelled" && UUID_RE.test(job.data.acquisitionJobId)) await rm(join(factoryStorage.workDir, `${job.data.acquisitionJobId}.part`), { force: true });
          return; // status already set by the API; .part kept for resume when paused
        }
        const message = (err as Error).message ?? String(err);
        const final = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
        await setJob(job.data.acquisitionJobId, { status: final ? "failed" : "queued", error: message.slice(0, 1000), ...(final ? { finished_at: new Date() } : {}) });
        if (final) {
          await query(`UPDATE media_assets SET status = 'failed', updated_at = NOW() WHERE id = (SELECT asset_id FROM acquisition_jobs WHERE id = $1) AND status = 'downloading'`, [job.data.acquisitionJobId]);
        }
        const src = await query<{ slug: string }>(
          `SELECT s.slug FROM acquisition_jobs j JOIN media_assets a ON a.id = j.asset_id JOIN media_sources s ON s.id = a.source_id WHERE j.id = $1`,
          [job.data.acquisitionJobId]
        );
        if (src.rows[0]) await recordSourceError(src.rows[0].slug, message);
        throw err;
      }
    },
    { connection: bullConnection, concurrency: Math.min(Math.max(n, 1), 8), lockDuration: 120_000 }
  );
  // Concurrency follows Factory settings (checked every minute) unless pinned by argument/env.
  if (concurrency === undefined && !process.env.FACTORY_DOWNLOAD_CONCURRENCY) {
    const sync = () => query<{ c: number }>(`SELECT max_download_concurrency c FROM factory_settings LIMIT 1`)
      .then(({ rows }) => { if (rows[0] && worker.concurrency !== rows[0].c) worker.concurrency = rows[0].c; })
      .catch(() => undefined);
    void sync();
    setInterval(sync, 60_000).unref();
  }
  worker.on("failed", (job, err) => logger.warn({ id: job?.data.acquisitionJobId, err: err.message }, "Factory download failed"));

  // Recovery: jobs the database says are queued/in flight but BullMQ lost (e.g. Redis flush).
  void query<{ id: string; attempts: number; scheduled_for: Date | null }>(
    `SELECT id, attempts, scheduled_for FROM acquisition_jobs WHERE status IN ('queued','scheduled','downloading','verifying','processing')`
  ).then(async ({ rows }) => {
    for (const r of rows) {
      const delayMs = r.scheduled_for ? new Date(r.scheduled_for).getTime() - Date.now() : 0;
      await enqueueAcquisition(r.id, { delayMs, attempt: r.attempts }).catch(() => undefined);
    }
    if (rows.length) logger.info({ jobs: rows.length }, "Factory downloads re-queued after start");
  }).catch((err) => logger.warn({ err: (err as Error).message }, "Factory recovery sweep failed"));

  logger.info({ concurrency: n, driver: factoryStorage.driver }, "Factory acquisition worker running");
  return worker;
}

// Standalone mode
if (require.main === module) {
  void import("../config/database").then(async ({ assertDbConnection }) => {
    await assertDbConnection();
    startFactoryAcquisitionWorker();
  });
}
