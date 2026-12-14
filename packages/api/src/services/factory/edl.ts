/**
 * Edit decision lists and caption timing.
 *
 * An EDL is an ordered list of clips cut from one source file, in source seconds.
 * Versions are immutable; every edit writes a new version.
 */
import { z } from "zod";
import type { TranscriptSegment } from "./analysis";

export const MAX_CLIPS = 60;

export const clipSchema = z.object({
  start: z.number().finite().min(0),
  end: z.number().finite().positive(),
  label: z.string().max(200).optional(),
});
export const clipsSchema = z.array(clipSchema).min(1).max(MAX_CLIPS);
export type Clip = z.infer<typeof clipSchema>;

const round3 = (n: number) => Math.round(n * 1000) / 1000;

export class EdlError extends Error {}

/** Validate clips against the source duration; returns normalized clips and their total length. */
export function normalizeClips(raw: unknown, sourceDuration: number): { clips: Clip[]; total: number } {
  const parsed = clipsSchema.safeParse(raw);
  if (!parsed.success) throw new EdlError(parsed.error.issues[0]?.message ?? "Invalid clip list");
  const clips: Clip[] = [];
  for (const [i, c] of parsed.data.entries()) {
    const start = round3(c.start);
    const end = round3(Math.min(c.end, sourceDuration));
    if (start >= sourceDuration) throw new EdlError(`Clip ${i + 1} starts after the end of the source (${sourceDuration.toFixed(1)}s)`);
    if (end - start < 0.5) throw new EdlError(`Clip ${i + 1} is shorter than half a second`);
    clips.push({ start, end, ...(c.label ? { label: c.label } : {}) });
  }
  const total = round3(clips.reduce((s, c) => s + (c.end - c.start), 0));
  if (total > 3600) throw new EdlError("An episode can't be longer than one hour");
  return { clips, total };
}

export interface Cue { start: number; end: number; text: string }

/**
 * Map transcript segments onto the edited timeline. A segment that crosses a
 * clip boundary is trimmed to the part inside the clip; `offset` shifts every
 * cue (the intro card length).
 */
export function cuesForClips(segments: TranscriptSegment[], clips: Clip[], offset: number): Cue[] {
  const cues: Cue[] = [];
  let timeline = offset;
  for (const clip of clips) {
    for (const s of segments) {
      if (s.end <= clip.start || s.start >= clip.end) continue;
      const a = Math.max(s.start, clip.start), b = Math.min(s.end, clip.end);
      if (b - a < 0.3) continue;
      cues.push({ start: round3(timeline + (a - clip.start)), end: round3(timeline + (b - clip.start)), text: s.text });
    }
    timeline += clip.end - clip.start;
  }
  return cues;
}

function stamp(t: number, sep: "," | "."): string {
  const ms = Math.max(0, Math.round(t * 1000));
  const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000), s = Math.floor((ms % 60000) / 1000);
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${pad(h)}:${pad(m)}:${pad(s)}${sep}${pad(ms % 1000, 3)}`;
}

/** Caption text never carries markup through: strip tags and arrows that would break the format. */
function cleanCue(text: string): string {
  return text.replace(/<[^>]*>/g, "").replace(/-->/g, "→").replace(/\r?\n\s*\r?\n/g, "\n").trim();
}

export function toSrt(cues: Cue[]): string {
  return cues.map((c, i) => `${i + 1}\n${stamp(c.start, ",")} --> ${stamp(c.end, ",")}\n${cleanCue(c.text)}\n`).join("\n");
}

export function toVtt(cues: Cue[]): string {
  return "WEBVTT\n\n" + cues.map((c) => `${stamp(c.start, ".")} --> ${stamp(c.end, ".")}\n${cleanCue(c.text)}\n`).join("\n");
}
