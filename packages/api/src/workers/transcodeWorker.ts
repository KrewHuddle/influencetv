import { spawn } from "child_process";
import { mkdir, readdir, writeFile } from "fs/promises";
import { join } from "path";
import { Worker, type Job } from "bullmq";
import { TRANSCODE_QUEUE, type TranscodeJob } from "../config/queue";
import { redisClient, bullConnection } from "../config/redis";
import { pushNewEpisodes } from "../services/push";
import { query } from "../config/database";
import { buckets, cdnUrl } from "../config/storage";
import { downloadToFile, uploadFile } from "../utils/s3";
import { sendEmail } from "../config/email";
import { getIo, rooms } from "../sockets";
import { logger } from "../config/logger";
import { TRANSCODE_NICE, niced } from "../utils/nice";
import { beginAttempt, endAttempt, isCurrent, trackChild, type Attempt } from "./transcodeAttempt";


// HLS ladder, tallest first: [name, height, video bitrate].
const LADDER: Array<[string, number, string]> = [
  ["1080p", 1080, "2500k"],
  ["720p", 720, "1500k"],
  ["480p", 480, "600k"],
  ["360p", 360, "400k"],
];

const STALL_MS = 15 * 60 * 1000;

function run(cmd: string, args: string[], attempt?: Attempt): Promise<void> {
  return new Promise((resolve, reject) => {
    // ffmpeg shares the droplet with the live playout encoder, so it runs at
    // the lowest priority. The priority goes on the child, not on this Node
    // process: a niced worker cannot renew its BullMQ lock on a loaded host.
    const n = niced(cmd, args, TRANSCODE_NICE);
    const p = spawn(n.cmd, n.args);
    if (attempt) trackChild(attempt, p);
    let stderr = "";
    // Keep only the tail: hours of progress lines would otherwise pile up in memory.
    // ffmpeg prints progress every second or so. If it goes silent for
    // STALL_MS it has hung (2026-12-16: one job sat for 7 hours and blocked
    // every upload behind it), so stop it and let the job fail or retry.
    let stalled = false;
    let watchdog = setTimeout(() => kill(), STALL_MS);
    const kill = () => {
      stalled = true;
      p.kill("SIGKILL");
    };
    p.stderr.on("data", (d) => {
      stderr = (stderr + d.toString()).slice(-4000);
      clearTimeout(watchdog);
      watchdog = setTimeout(() => kill(), STALL_MS);
    });
    p.on("error", (e) => {
      clearTimeout(watchdog);
      reject(e);
    });
    p.on("close", (code) => {
      clearTimeout(watchdog);
      if (code === 0) resolve();
      else if (stalled) reject(new Error(`${cmd} made no progress for ${STALL_MS / 60000} minutes and was stopped`));
      else reject(new Error(`${cmd} exited ${code}: ${stderr.slice(-500)}`));
    });
  });
}

/**
 * Quiet moments in a long video (seconds from the start), where an ad break
 * cuts in naturally. Only for videos long enough to get mid-show breaks.
 * Never fails the transcode: on any problem, no cue points.
 */
export function findCuePoints(file: string, durationSeconds: number): Promise<number[]> {
  if (durationSeconds < 17 * 60) return Promise.resolve([]);
  return new Promise((resolve) => {
    const found: number[] = [];
    let buf = "";
    const p = spawn("ffmpeg", ["-hide_banner", "-nostats", "-i", file, "-vn", "-af", "silencedetect=noise=-35dB:d=0.7", "-f", "null", "-"]);
    const timer = setTimeout(() => p.kill("SIGKILL"), 10 * 60_000);
    p.stderr.on("data", (d: Buffer) => {
      buf += d.toString();
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      for (const line of lines) {
        const m = /silence_end: ([\d.]+) \| silence_duration: ([\d.]+)/.exec(line);
        if (m) found.push(Math.round(Number(m[1]) - Number(m[2]) / 2));
      }
    });
    p.on("error", () => {
      clearTimeout(timer);
      resolve([]);
    });
    p.on("close", () => {
      clearTimeout(timer);
      resolve(found.filter((t) => t > 60 && t < durationSeconds - 60).slice(0, 500));
    });
  });
}

export interface SourceInfo {
  durationSeconds: number;
  /** Size as a viewer sees it (after any rotation flag). */
  width: number;
  height: number;
}

/** Length and on-screen size of a video file. */
export function probeSource(file: string): Promise<SourceInfo> {
  return new Promise((resolve, reject) => {
    const p = spawn("ffprobe", [
      "-v", "error", "-select_streams", "v:0",
      "-show_entries", "format=duration:stream=width,height:stream_tags=rotate:stream_side_data=rotation",
      "-of", "json", file,
    ]);
    let out = "";
    p.stdout.on("data", (d) => (out += d.toString()));
    p.on("error", reject);
    p.on("close", () => {
      try {
        const j = JSON.parse(out) as {
          format?: { duration?: string };
          streams?: Array<{ width?: number; height?: number; tags?: { rotate?: string }; side_data_list?: Array<{ rotation?: number }> }>;
        };
        const st = j.streams?.[0] ?? {};
        const rot = Math.abs(Number(st.side_data_list?.find((d) => d.rotation != null)?.rotation ?? st.tags?.rotate ?? 0)) % 180;
        const w = st.width ?? 0;
        const h = st.height ?? 0;
        resolve({
          durationSeconds: Math.round(parseFloat(j.format?.duration ?? "0") || 0),
          width: rot === 90 ? h : w,
          height: rot === 90 ? w : h,
        });
      } catch (err) {
        reject(err);
      }
    });
  });
}

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

export interface TranscodeResult {
  source: SourceInfo;
  /** Rendition folder names that were made, tallest first. */
  renditions: string[];
  mezzanine: string;
  master: string;
}

/**
 * Turn an upload into the HLS ladder plus the playout mezzanine, in `dir`.
 *
 * One ffmpeg run decodes the source once and writes the mezzanine and every
 * smaller size side by side. The tallest size is then cut straight from the
 * mezzanine without encoding it a second time. Sizes taller than the source
 * are skipped: a 720p upload is not blown up to 1080p.
 */
export async function transcodeToHls(original: string, dir: string, attempt?: Attempt): Promise<TranscodeResult> {
  const source = await probeSource(original);
  const srcH = source.height || 1080;
  const srcW = source.width || 1920;
  const fits = LADDER.filter(([, h]) => h <= srcH);
  const ladder = fits.length ? fits : [LADDER[LADDER.length - 1]];
  const [topName, topH] = ladder[0];
  const lower = ladder.slice(1);
  const mezzanine = join(dir, "mezzanine.mp4");

  const hlsOut = (name: string) => {
    const outDir = join(dir, name);
    return [
      "-hls_time", "6", "-hls_list_size", "0", "-hls_playlist_type", "vod",
      "-hls_segment_filename", join(outDir, "seg_%03d.ts"),
      "-f", "hls", join(outDir, "index.m3u8"),
    ];
  };
  for (const [name] of ladder) await mkdir(join(dir, name), { recursive: true });

  // A keyframe every 2 seconds whatever the frame rate, so sizes line up and
  // the tallest one can be cut from the mezzanine without re-encoding.
  const gop = ["-force_key_frames", "expr:gte(t,n_forced*2)", "-sc_threshold", "0"];
  const audio = ["-c:a", "aac", "-b:a", "128k", "-ac", "2"];
  const split =
    `[0:v]split=${lower.length + 1}[m]${lower.map((_, i) => `[s${i}]`).join("")};` +
    `[m]scale=-2:${topH}[vm]` +
    lower.map(([, h], i) => `;[s${i}]scale=-2:${h}[v${i}]`).join("");

  await run("ffmpeg", [
    "-y", "-nostats", "-loglevel", "error", "-i", original,
    "-filter_complex", split,
    // playout mezzanine (also the source of the tallest HLS size)
    "-map", "[vm]", "-map", "0:a:0?",
    "-c:v", "libx264", "-preset", "veryfast", "-profile:v", "high", "-pix_fmt", "yuv420p",
    ...gop, ...audio, "-movflags", "+faststart", mezzanine,
    ...lower.flatMap(([name, , bitrate], i) => [
      "-map", `[v${i}]`, "-map", "0:a:0?",
      "-c:v", "libx264", "-preset", "veryfast", "-profile:v", "main", "-pix_fmt", "yuv420p",
      "-b:v", bitrate, ...gop, ...audio, ...hlsOut(name),
    ]),
  ], attempt);

  await run("ffmpeg", [
    "-y", "-nostats", "-loglevel", "error", "-i", mezzanine,
    "-map", "0:v:0", "-map", "0:a:0?", "-c", "copy", ...hlsOut(topName),
  ], attempt);

  const masterLines = ["#EXTM3U", "#EXT-X-VERSION:3"];
  for (const [name, h, bitrate] of ladder) {
    masterLines.push(
      `#EXT-X-STREAM-INF:BANDWIDTH=${parseInt(bitrate) * 1000},RESOLUTION=${even((srcW * h) / srcH)}x${h}`,
      `${name}/index.m3u8`
    );
  }
  const master = join(dir, "master.m3u8");
  await writeFile(master, masterLines.join("\n") + "\n");
  return { source, renditions: ladder.map(([n]) => n), mezzanine, master };
}

const contentTypeFor = (name: string) =>
  name.endsWith(".m3u8")
    ? "application/vnd.apple.mpegurl"
    : name.endsWith(".ts")
      ? "video/mp2t"
      : name.endsWith(".jpg")
        ? "image/jpeg"
        : "application/octet-stream";

async function processVideo(job: Job<TranscodeJob>): Promise<void> {
  const { videoId, s3OriginalKey, userId, replace } = job.data;
  if (job.attemptsMade > 0) logger.warn({ videoId, attempt: job.attemptsMade + 1 }, "Transcode retry: starting over");

  // A replacement keeps the YouTube version on the air while it processes.
  if (!replace) await query("UPDATE videos SET status = 'processing' WHERE id = $1", [videoId]);
  await redisClient.set(`transcode:progress:${videoId}`, "5", "EX", 3600);
  // Fresh, empty work folder. A retry (lock lost under load, crash, redeploy)
  // must not fail on files the previous try left behind, and an older attempt
  // for the same video still running in this process is stopped first.
  const attempt = await beginAttempt(videoId);
  const dir = attempt.dir;
  const original = join(dir, "original.mp4");

  try {
    // 1. Download source.
    await downloadToFile(buckets.uploads, s3OriginalKey, original);
    await redisClient.set(`transcode:progress:${videoId}`, "20", "EX", 3600);

    // 2-3. Every size, the playout mezzanine and the master playlist.
    const { source, mezzanine: mezz } = await transcodeToHls(original, dir, attempt);
    const duration = source.durationSeconds;
    const isVertical = source.height > source.width;
    await redisClient.set(`transcode:progress:${videoId}`, "80", "EX", 3600);

    // 3.5 Natural pauses for mid-show ad breaks.
    const cues = await findCuePoints(mezz, duration);

    // 4. Thumbnail at 10% of duration.
    const thumb = join(dir, "thumbnail.jpg");
    await run("ffmpeg", [
      "-ss", String(Math.max(1, Math.floor(duration * 0.1))),
      "-i", original, "-vframes", "1", "-q:v", "3", thumb,
    ], attempt);

    // 5. No automatic frame check: it kept hiding ordinary podcast clips.
    // Only content sent in through "Get on Influence TV" waits for review.
    const held = await query<{ held_for_review: boolean }>("SELECT held_for_review FROM videos WHERE id = $1", [videoId]);
    const needsReview = Boolean(held.rows[0]?.held_for_review);

    // A newer attempt took this video over (lock lost while encoding): stop
    // before touching S3 or the database, so only one attempt publishes.
    if (!isCurrent(attempt)) throw new Error(`transcode attempt for ${videoId} was superseded by a retry`);

    // 6. Upload HLS tree + thumbnail.
    await uploadDir(dir, `${videoId}/hls`);
    // Thumbnails live in the VIDEOS bucket (same as HLS): one CDN hostname can
    // only front one Spaces bucket, and cdn.* fronts itvn-videos.
    const thumbKey = `thumbnails/${videoId}.jpg`;
    await uploadFile(buckets.videos, thumbKey, thumb, "image/jpeg", "public-read");

    // 6.5 The mezzanine goes to the PERMANENT assets bucket for linear playout
    // (the uploads source expires after 24h).
    const mezzKey = `mezzanine/${videoId}.mp4`;
    await uploadFile(buckets.assets, mezzKey, mezz, "video/mp4");

    // 7. Persist ready state.
    const hlsUrl = cdnUrl(`${videoId}/hls/master.m3u8`);
    const thumbnailUrl = cdnUrl(thumbKey); // assets served via same CDN prefix
    await query(
      `UPDATE videos SET status = CASE WHEN $9 THEN 'rejected'::video_status ELSE 'ready'::video_status END,
         hls_url=$1, s3_hls_key=$2,
         thumbnail_url = CASE WHEN $8 OR thumbnail_custom THEN COALESCE(thumbnail_url, $3) ELSE $3 END,
         duration_seconds=$4, s3_mezzanine_key=$5,
         is_vertical=$7,
         rejection_reason = CASE WHEN held_for_review AND $9 THEN 'needs review: submitted content'
                                 WHEN $9 THEN 'needs review: flagged by the automatic content check' ELSE NULL END,
         published_at=COALESCE(published_at, NOW())
       WHERE id=$6`,
      // A replaced YouTube title keeps its YouTube thumbnail (usually the
      // designed one).
      [hlsUrl, `${videoId}/hls/`, thumbnailUrl, duration, mezzKey, videoId, isVertical, Boolean(replace), needsReview && !replace]
    );
    if (replace) {
      // Channels now air the file; on demand it keeps playing from YouTube.
      await query(
        `UPDATE videos SET replaced_youtube_id = COALESCE(youtube_video_id, replaced_youtube_id),
           replacing_since = NULL, replace_error = NULL,
           type = CASE WHEN type = 'youtube_embed' THEN 'episode'::video_type ELSE type END
         WHERE id = $1`,
        [videoId]
      );
    }
    await query("UPDATE videos SET ad_cue_points = $2 WHERE id = $1", [videoId, cues.length ? cues : null]);
    await redisClient.set(`transcode:progress:${videoId}`, "100", "EX", 3600);

    // Already filed in a show (uploaded straight into it): tell the phones.
    const inShow = await query<{ show_id: string | null }>("SELECT show_id FROM videos WHERE id = $1", [videoId]);
    if (inShow.rows[0]?.show_id && !(needsReview && !replace)) await pushNewEpisodes(inShow.rows[0].show_id, [videoId]);

    // 8. Notify.
    try {
      getIo().to(rooms.user(userId)).emit("video-ready", { videoId, hlsUrl });
    } catch {
      /* socket optional in worker process */
    }
    const { rows } = await query<{ email: string; title: string; status: string }>(
      `SELECT u.email, v.title, v.status FROM videos v JOIN users u ON u.id = v.creator_id WHERE v.id=$1`,
      [videoId]
    );
    if (rows[0]) {
      if (needsReview && !replace) {
        await sendEmail(
          rows[0].email,
          "Your video is being reviewed",
          `<p>“${rows[0].title}” finished processing. Our automatic check asked a person to look at it before it goes public, which usually takes a day.</p>`,
          `“${rows[0].title}” is being reviewed before it goes public.`
        );
        return;
      }
      // Held for release (the database keeps it at 'scheduled', not 'ready').
      const held = rows[0].status === "scheduled";
      await sendEmail(
        rows[0].email,
        replace ? "Your original file is ready" : "Your video is ready",
        replace
          ? `<p>“${rows[0].title}” now airs from your file on channels, including the TV apps. On demand it still plays from YouTube.</p>`
          : `<p>“${rows[0].title}” finished processing and ${held ? "is waiting to be released. Nobody can see it yet." : "is ready to schedule."}</p>`,
        replace ? `“${rows[0].title}” now airs from your file on channels.` : `“${rows[0].title}” is ${held ? "waiting to be released" : "ready to schedule"}.`
      );
    }
  } finally {
    await endAttempt(attempt);
  }
}

/** Recursively upload a local dir tree to videos bucket under keyPrefix. */
async function uploadDir(localDir: string, keyPrefix: string): Promise<void> {
  const entries = await readdir(localDir, { withFileTypes: true });
  for (const e of entries) {
    const local = join(localDir, e.name);
    if (e.isDirectory()) {
      await uploadDir(local, `${keyPrefix}/${e.name}`);
    } else if (e.name.endsWith(".m3u8") || e.name.endsWith(".ts")) {
      await uploadFile(
        buckets.videos,
        `${keyPrefix}/${e.name}`,
        local,
        contentTypeFor(e.name),
        "public-read"
      );
    }
  }
}

export function startTranscodeWorker(): Worker<TranscodeJob> {
  // Concurrency is env-tunable so a dedicated transcode droplet (Phase 6.3) can
  // run more parallel ffmpeg jobs than the shared API host's default of 2.
  const concurrency = Number(process.env.TRANSCODE_CONCURRENCY) || 2;
  const worker = new Worker<TranscodeJob>(TRANSCODE_QUEUE, processVideo, {
    connection: bullConnection,
    concurrency,
    // Production, 2026-12-14 (streaming droplet, 4 vCPUs, load average 19):
    // 3–5 minute 1080p uploads took 25–45 minutes and pm2 logs showed
    // `Missing lock for job <videoId>. moveToCompleted` / `moveToDelayed`.
    // With BullMQ's default 30 s lock the renewal timer of the (then niced)
    // worker missed its slot, the stalled checker requeued the job and a
    // second ffmpeg started from scratch. A 10 minute lock (renewed every
    // 5 minutes) rides out any scheduling gap, and a job may stall three
    // times before BullMQ gives up on it, instead of once.
    lockDuration: 10 * 60 * 1000,
    maxStalledCount: 3,
  });
  worker.on("failed", async (job, err) => {
    logger.error({ jobId: job?.id, err }, "Transcode failed");
    if (job && job.attemptsMade >= (job.opts.attempts ?? 1)) {
      // A failed replacement leaves the YouTube version playing.
      const sql = job.data.replace
        ? "UPDATE videos SET replacing_since = NULL, replace_error = 'The file couldn''t be processed. Try exporting it as MP4.' WHERE id=$1"
        : "UPDATE videos SET status='failed' WHERE id=$1";
      await query(sql, [job.data.videoId]).catch(() => undefined);
    }
  });
  worker.on("ready", () => logger.info({ concurrency }, "Transcode worker ready"));
  return worker;
}
