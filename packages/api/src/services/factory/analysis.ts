/**
 * Media analysis with tools already on the worker host — no Python, no cloud:
 *   scenes      → ffmpeg `scdet` filter
 *   silences    → ffmpeg `silencedetect`
 *   transcript  → whisper.cpp (`whisper-cli`) with a local ggml model, when configured
 *
 * Every external command runs with an argument array (no shell) on paths the
 * worker created itself.
 */
import { spawn } from "child_process";
import { FACTORY_NICE, niced } from "../../utils/nice";
import { createInterface } from "readline";
import { access, readFile, rm } from "fs/promises";
import { join } from "path";

export interface Scene { idx: number; start: number; end: number; cutScore: number | null }
export interface Silence { start: number; end: number }
export interface TranscriptSegment { idx: number; start: number; end: number; text: string }
export interface TranscriptResult { provider: string; model: string; language: string | null; segments: TranscriptSegment[] }

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** Run a command, feeding each stdout+stderr line to `onLine`. Rejects on non-zero exit. */
function runLines(
  cmd: string, args: string[], onLine: (line: string) => void,
  opts: { timeoutMs?: number; signal?: { aborted: boolean } } = {}
): Promise<void> {
  return new Promise((resolve, reject) => {
    const n = niced(cmd, args, FACTORY_NICE);
    const p = spawn(n.cmd, n.args, { stdio: ["ignore", "pipe", "pipe"] });
    let tail = "";
    const t = setTimeout(() => p.kill("SIGKILL"), opts.timeoutMs ?? 6 * 3600_000);
    const abortPoll = opts.signal ? setInterval(() => { if (opts.signal!.aborted) p.kill("SIGKILL"); }, 1000) : null;
    const feed = (stream: NodeJS.ReadableStream) =>
      createInterface({ input: stream }).on("line", (l) => { tail = (tail + l + "\n").slice(-2000); onLine(l); });
    feed(p.stdout);
    feed(p.stderr);
    p.on("error", (e) => { clearTimeout(t); if (abortPoll) clearInterval(abortPoll); reject(e); });
    p.on("close", (code) => {
      clearTimeout(t);
      if (abortPoll) clearInterval(abortPoll);
      if (opts.signal?.aborted) return reject(new Error("aborted"));
      code === 0 ? resolve() : reject(new Error(`${cmd} exited ${code}: ${tail.slice(-500)}`));
    });
  });
}

// ───────────────────────── ffmpeg capabilities ─────────────────────────
export interface FfmpegCaps { drawtext: boolean; subtitles: boolean; scdet: boolean; silencedetect: boolean; loudnorm: boolean }
let capsCache: FfmpegCaps | null = null;

/** Which optional filters this host's ffmpeg was built with (drawtext needs freetype, subtitles needs libass). */
export async function ffmpegCaps(): Promise<FfmpegCaps> {
  if (capsCache) return capsCache;
  const names = new Set<string>();
  await runLines("ffmpeg", ["-hide_banner", "-filters"], (l) => {
    const m = /^\s*[A-Z.|]{2,4}\s+(\S+)\s/.exec(l);
    if (m) names.add(m[1]);
  }, { timeoutMs: 30_000 });
  capsCache = {
    drawtext: names.has("drawtext"), subtitles: names.has("subtitles"), scdet: names.has("scdet"),
    silencedetect: names.has("silencedetect"), loudnorm: names.has("loudnorm"),
  };
  return capsCache;
}

// ───────────────────────── scenes ─────────────────────────
/**
 * Scene boundaries via ffmpeg scdet on a 320px-wide copy of the picture.
 * `threshold` is scdet's 0–100 score (10 is ffmpeg's default).
 */
export async function detectScenes(
  file: string, durationSeconds: number, threshold: number,
  onProgress?: (fraction: number) => void, signal?: { aborted: boolean }
): Promise<Scene[]> {
  const cuts: Array<{ t: number; score: number | null }> = [];
  let lastPts = 0;
  let lastScore: number | null = null;
  let lastReport = 0;
  const thr = Math.min(100, Math.max(1, threshold));
  await runLines("ffmpeg", [
    "-hide_banner", "-nostats", "-i", file, "-an", "-sn", "-dn",
    "-vf", `scale=320:-2,scdet=threshold=${thr},metadata=mode=print:file=-`, "-f", "null", "-",
  ], (line) => {
    const pts = /pts_time:([\d.]+)/.exec(line);
    if (pts) {
      lastPts = Number(pts[1]);
      if (onProgress && durationSeconds > 0 && lastPts - lastReport > 5) {
        lastReport = lastPts;
        onProgress(Math.min(1, lastPts / durationSeconds));
      }
      return;
    }
    const sc = /lavfi\.scd\.score=([\d.]+)/.exec(line);
    if (sc) { lastScore = Number(sc[1]); return; }
    const tm = /lavfi\.scd\.time=([\d.]+)/.exec(line);
    if (tm) cuts.push({ t: Number(tm[1]), score: lastScore });
  }, { signal });

  const end = durationSeconds > 0 ? durationSeconds : lastPts;
  const bounds = cuts.filter((c) => c.t > 0.25 && c.t < end - 0.25).sort((a, b) => a.t - b.t);
  const scenes: Scene[] = [];
  let start = 0;
  let score: number | null = null;
  for (const c of bounds) {
    if (c.t - start < 0.5) continue; // ignore flicker cuts
    scenes.push({ idx: scenes.length, start: round3(start), end: round3(c.t), cutScore: score });
    start = c.t;
    score = c.score;
  }
  if (end - start > 0) scenes.push({ idx: scenes.length, start: round3(start), end: round3(end), cutScore: score });
  return scenes;
}

// ───────────────────────── silences ─────────────────────────
export async function detectSilences(file: string, signal?: { aborted: boolean }, noiseDb = -35, minSeconds = 0.6): Promise<Silence[]> {
  const out: Silence[] = [];
  let open: number | null = null;
  await runLines("ffmpeg", [
    "-hide_banner", "-nostats", "-i", file, "-vn", "-sn", "-dn",
    "-af", `silencedetect=n=${noiseDb}dB:d=${minSeconds}`, "-f", "null", "-",
  ], (line) => {
    const s = /silence_start: (-?[\d.]+)/.exec(line);
    if (s) { open = Math.max(0, Number(s[1])); return; }
    const e = /silence_end: ([\d.]+)/.exec(line);
    if (e && open !== null) { out.push({ start: round3(open), end: round3(Number(e[1])) }); open = null; }
  }, { signal });
  return out;
}

// ───────────────────────── transcription (whisper.cpp) ─────────────────────────
export function whisperConfig(): { bin: string; model: string | null; language: string; threads: number } {
  return {
    bin: process.env.WHISPER_CPP_BIN || "whisper-cli",
    model: process.env.WHISPER_MODEL || null,
    language: process.env.WHISPER_LANGUAGE || "auto",
    threads: Math.max(1, Number(process.env.WHISPER_THREADS ?? 4)),
  };
}

/** Why transcription can't run on this host, or null when it can. */
export async function whisperUnavailableReason(): Promise<string | null> {
  const cfg = whisperConfig();
  if (!cfg.model) return "WHISPER_MODEL is not set (path to a whisper.cpp ggml model)";
  try { await access(cfg.model); } catch { return `Whisper model not found at ${cfg.model}`; }
  return null;
}

interface WhisperJson {
  result?: { language?: string };
  transcription?: Array<{ offsets?: { from?: number; to?: number }; text?: string }>;
}

const SAFE_ID = /^[0-9a-f-]{36}$/i;

export async function transcribe(
  file: string, workDir: string, jobId: string, hasAudio: boolean, signal?: { aborted: boolean }
): Promise<TranscriptResult> {
  if (!SAFE_ID.test(jobId)) throw new Error("Invalid job id");
  const cfg = whisperConfig();
  if (!cfg.model) throw new Error("WHISPER_MODEL is not set");
  const model = cfg.model;
  const wav = join(workDir, `${jobId}.wav`);
  const outBase = join(workDir, `${jobId}.whisper`);
  try {
    if (!hasAudio) return { provider: "whisper.cpp", model: modelName(model), language: null, segments: [] };
    await runLines("ffmpeg", ["-hide_banner", "-nostats", "-y", "-i", file, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", wav], () => {}, { signal });
    await runLines(cfg.bin, [
      "-m", model, "-f", wav, "-l", cfg.language, "-t", String(cfg.threads), "-oj", "-of", outBase, "-np",
    ], () => {}, { signal });
    const j = JSON.parse(await readFile(`${outBase}.json`, "utf8")) as WhisperJson;
    const segments: TranscriptSegment[] = [];
    for (const s of j.transcription ?? []) {
      const text = (s.text ?? "").replace(/\s+/g, " ").trim();
      const from = Number(s.offsets?.from), to = Number(s.offsets?.to);
      if (!text || !Number.isFinite(from) || !Number.isFinite(to) || to <= from) continue;
      if (/^\[(BLANK_AUDIO|MUSIC|SILENCE)\]$/i.test(text)) continue;
      segments.push({ idx: segments.length, start: round3(from / 1000), end: round3(to / 1000), text: text.slice(0, 2000) });
    }
    return { provider: "whisper.cpp", model: modelName(model), language: j.result?.language ?? null, segments };
  } finally {
    await rm(wav, { force: true });
    await rm(`${outBase}.json`, { force: true });
  }
}

function modelName(path: string): string {
  return path.split("/").pop() ?? path;
}
