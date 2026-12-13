/** ffprobe / ffmpeg / hashing helpers for acquired media. */
import { spawn } from "child_process";
import { createHash } from "crypto";
import { createReadStream } from "fs";

export interface ProbeResult {
  container: string | null;
  durationSeconds: number | null;
  videoCodec: string | null;
  audioCodec: string | null;
  width: number | null;
  height: number | null;
  frameRate: number | null;
  hasVideo: boolean;
  raw: unknown;
}

function runCapture(cmd: string, args: string[], timeoutMs = 120_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args);
    let out = "";
    let err = "";
    const t = setTimeout(() => p.kill("SIGKILL"), timeoutMs);
    p.stdout.on("data", (d) => (out += d.toString()));
    p.stderr.on("data", (d) => (err = (err + d.toString()).slice(-2000)));
    p.on("error", (e) => { clearTimeout(t); reject(e); });
    p.on("close", (code) => {
      clearTimeout(t);
      code === 0 ? resolve(out) : reject(new Error(`${cmd} exited ${code}: ${err.slice(-400)}`));
    });
  });
}

function fps(rate?: string): number | null {
  if (!rate || !rate.includes("/")) return null;
  const [n, d] = rate.split("/").map(Number);
  return d ? Math.round((n / d) * 1000) / 1000 : null;
}

export async function probe(file: string): Promise<ProbeResult> {
  const out = await runCapture("ffprobe", ["-v", "error", "-show_format", "-show_streams", "-of", "json", file]);
  const j = JSON.parse(out) as {
    format?: { format_name?: string; duration?: string };
    streams?: Array<{ codec_type?: string; codec_name?: string; width?: number; height?: number; avg_frame_rate?: string; disposition?: { attached_pic?: number } }>;
  };
  const v = j.streams?.find((s) => s.codec_type === "video" && !s.disposition?.attached_pic);
  const a = j.streams?.find((s) => s.codec_type === "audio");
  return {
    container: j.format?.format_name ?? null,
    durationSeconds: j.format?.duration ? Number(j.format.duration) : null,
    videoCodec: v?.codec_name ?? null,
    audioCodec: a?.codec_name ?? null,
    width: v?.width ?? null,
    height: v?.height ?? null,
    frameRate: fps(v?.avg_frame_rate),
    hasVideo: !!v,
    raw: j,
  };
}

/** Grab one frame at `atSeconds` as a 640px-wide JPEG. */
export async function thumbnail(file: string, atSeconds: number, outFile: string): Promise<void> {
  await runCapture("ffmpeg", [
    "-hide_banner", "-loglevel", "error", "-y", "-ss", String(Math.max(0, atSeconds)), "-i", file,
    "-frames:v", "1", "-vf", "scale=640:-2", "-q:v", "3", outFile,
  ], 60_000);
}

/** One pass over the file: SHA-256 and MD5. */
export function hashFile(file: string): Promise<{ sha256: string; md5: string; size: number }> {
  return new Promise((resolve, reject) => {
    const sha = createHash("sha256");
    const md5 = createHash("md5");
    let size = 0;
    createReadStream(file)
      .on("data", (c) => { sha.update(c); md5.update(c); size += (c as Buffer).length; })
      .on("error", reject)
      .on("end", () => resolve({ sha256: sha.digest("hex"), md5: md5.digest("hex"), size }));
  });
}

const MIME: Record<string, string> = {
  mp4: "video/mp4", m4v: "video/mp4", mov: "video/quicktime", mkv: "video/x-matroska", webm: "video/webm",
  ogv: "video/ogg", ogg: "video/ogg", avi: "video/x-msvideo", mpg: "video/mpeg", mpeg: "video/mpeg",
  wmv: "video/x-ms-wmv", flv: "video/x-flv", ts: "video/mp2t",
};
export function mimeFor(ext: string): string {
  return MIME[ext.toLowerCase()] ?? "application/octet-stream";
}
