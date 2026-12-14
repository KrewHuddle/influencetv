/**
 * Episode render: intro card + clips + outro card → H.264/AAC MP4.
 *
 * Each clip is its own input with fast input seeking (-ss/-t), so a clip deep in a
 * feature film doesn't decode the whole film. Text on cards is passed to drawtext
 * through `textfile=` (never interpolated into the filter graph). Optional features
 * (drawtext, burned-in captions, loudness normalization) are used only when this
 * host's ffmpeg has the filter; otherwise the render continues and records a warning.
 */
import { spawn } from "child_process";
import { FACTORY_NICE, niced } from "../../utils/nice";
import { createInterface } from "readline";
import { writeFile } from "fs/promises";
import { join } from "path";
import type { Clip } from "./edl";
import type { FfmpegCaps } from "./analysis";

export interface BrandingSnapshot {
  name: string;
  intro_text: string | null;
  outro_text: string | null;
  intro_seconds: number;
  outro_seconds: number;
  background_color: string;
  text_color: string;
  output_width: number;
  output_height: number;
  burn_captions: boolean;
  normalize_audio: boolean;
  /** libass font size (script units; 16 is the usual default). Older snapshots lack it. */
  caption_font_size?: number;
  /** Opaque box behind captions for contrast (Transit preset). */
  caption_box?: boolean;
}

/** libass style for burned-in captions. */
export function captionStyle(b: Pick<BrandingSnapshot, "caption_font_size" | "caption_box">): string {
  const size = Math.min(40, Math.max(10, Math.round(b.caption_font_size ?? 16)));
  return b.caption_box
    ? `Fontsize=${size},BorderStyle=3,Outline=1,Shadow=0,BackColour=&H80000000,MarginV=24`
    : `Fontsize=${size},BorderStyle=1,Outline=2,Shadow=0,MarginV=20`;
}

export interface RenderPlan { args: string[]; totalSeconds: number; warnings: string[] }

const FPS = 30;
const hex = (c: string) => (/^#[0-9a-fA-F]{6}$/.test(c) ? `0x${c.slice(1)}` : "0x000000");
const num = (n: number) => (Math.round(n * 1000) / 1000).toFixed(3);

/** Escape a filesystem path for use as a filter option value (paths are worker-generated). */
function filterPath(p: string): string {
  return p.replace(/\\/g, "\\\\").replace(/:/g, "\\:").replace(/'/g, "\\'");
}

export async function buildRenderPlan(input: {
  source: string; hasAudio: boolean; clips: Clip[]; branding: BrandingSnapshot; caps: FfmpegCaps;
  workDir: string; jobId: string; introText: string | null; outroText: string | null;
  srtPath: string | null; output: string;
}): Promise<RenderPlan> {
  const { clips, branding: b, caps } = input;
  if (!/^[0-9a-f-]{36}$/i.test(input.jobId)) throw new Error("Invalid job id");
  const W = b.output_width, H = b.output_height;
  const warnings: string[] = [];
  const args: string[] = ["-hide_banner", "-nostats", "-y"];
  for (const c of clips) args.push("-ss", num(c.start), "-t", num(c.end - c.start), "-i", input.source);

  const fontFile = process.env.FACTORY_FONT_FILE;
  const graph: string[] = [];
  const parts: string[] = [];

  const card = async (label: string, seconds: number, text: string | null): Promise<void> => {
    if (seconds <= 0) return;
    let v = `color=c=${hex(b.background_color)}:s=${W}x${H}:r=${FPS}:d=${num(seconds)},format=yuv420p,setsar=1`;
    if (text) {
      if (caps.drawtext) {
        const tf = join(input.workDir, `${input.jobId}.${label}.txt`);
        await writeFile(tf, text.slice(0, 200), "utf8");
        const font = fontFile ? `:fontfile='${filterPath(fontFile)}'` : "";
        v += `,drawtext=textfile='${filterPath(tf)}'${font}:fontcolor=${hex(b.text_color)}:fontsize=${Math.round(H / 14)}:x=(w-text_w)/2:y=(h-text_h)/2`;
      } else {
        warnings.push(`This host's ffmpeg has no drawtext filter; the ${label} card was rendered without text.`);
      }
    }
    graph.push(`${v}[v${label}]`);
    graph.push(`anullsrc=r=48000:cl=stereo,atrim=duration=${num(seconds)}[a${label}]`);
    parts.push(`[v${label}][a${label}]`);
  };

  await card("intro", b.intro_seconds, input.introText);
  clips.forEach((c, i) => {
    const d = num(c.end - c.start);
    graph.push(
      `[${i}:v:0]setpts=PTS-STARTPTS,scale=${W}:${H}:force_original_aspect_ratio=decrease,` +
      `pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=${FPS},format=yuv420p,trim=duration=${d}[v${i}]`
    );
    graph.push(
      input.hasAudio
        ? `[${i}:a:0]asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,atrim=duration=${d}[a${i}]`
        : `anullsrc=r=48000:cl=stereo,atrim=duration=${d}[a${i}]`
    );
    parts.push(`[v${i}][a${i}]`);
  });
  await card("outro", b.outro_seconds, input.outroText);

  graph.push(`${parts.join("")}concat=n=${parts.length}:v=1:a=1[vc][ac]`);

  let vOut = "vc";
  if (b.burn_captions) {
    if (!input.srtPath) warnings.push("Burned-in captions were requested but there is no transcript for this source.");
    else if (!caps.subtitles) warnings.push("Burned-in captions were requested but this host's ffmpeg has no subtitles filter (libass); captions are delivered as SRT/VTT files only.");
    else { graph.push(`[vc]subtitles=filename='${filterPath(input.srtPath)}':force_style='${captionStyle(b)}'[vs]`); vOut = "vs"; }
  }
  let aOut = "ac";
  if (b.normalize_audio) {
    if (caps.loudnorm) { graph.push(`[ac]loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000[an]`); aOut = "an"; }
    else warnings.push("This host's ffmpeg has no loudnorm filter; audio was not normalized.");
  }

  args.push(
    "-filter_complex", graph.join(";"),
    "-map", `[${vOut}]`, "-map", `[${aOut}]`,
    "-c:v", "libx264", "-preset", process.env.FACTORY_RENDER_PRESET || "veryfast", "-crf", "21",
    "-pix_fmt", "yuv420p", "-r", String(FPS),
    "-c:a", "aac", "-b:a", "160k", "-ar", "48000",
    "-movflags", "+faststart", "-progress", "pipe:1",
    input.output,
  );
  const totalSeconds = b.intro_seconds + b.outro_seconds + clips.reduce((s, c) => s + (c.end - c.start), 0);
  return { args, totalSeconds, warnings };
}

/** Run ffmpeg, reporting progress (0–1) from `-progress pipe:1`. Kill via signal.aborted. */
export function runRender(
  args: string[], totalSeconds: number, onProgress: (f: number) => void, signal: { aborted: boolean }
): Promise<void> {
  return new Promise((resolve, reject) => {
    // Low priority on the render itself, not on the worker process (a niced
    // worker loses its BullMQ lock under load; see utils/nice).
    const n = niced("ffmpeg", args, FACTORY_NICE);
    const p = spawn(n.cmd, n.args, { stdio: ["ignore", "pipe", "pipe"] });
    let tail = "";
    const poll = setInterval(() => { if (signal.aborted) p.kill("SIGKILL"); }, 1000);
    createInterface({ input: p.stdout }).on("line", (l) => {
      const m = /^out_time_us=(\d+)/.exec(l) ?? /^out_time_ms=(\d+)/.exec(l);
      if (m && totalSeconds > 0) onProgress(Math.min(1, Number(m[1]) / 1e6 / totalSeconds));
    });
    createInterface({ input: p.stderr }).on("line", (l) => { tail = (tail + l + "\n").slice(-3000); });
    p.on("error", (e) => { clearInterval(poll); reject(e); });
    p.on("close", (code) => {
      clearInterval(poll);
      if (signal.aborted) return reject(new Error("aborted"));
      code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}: ${tail.slice(-800)}`));
    });
  });
}
