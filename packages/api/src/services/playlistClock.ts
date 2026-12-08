/**
 * The clock for a playlist channel. Pure maths, no database.
 *
 * A playlist loops forever from the moment it started. After each video there
 * is an optional ad break of fixed length, so the loop is
 *   video 1, break, video 2, break, ... video N, break, video 1, ...
 * and every viewer who asks "what is on?" at the same instant gets the same
 * answer.
 */
export interface PlaylistEntry {
  videoId: string;
  title: string;
  durationSeconds: number;
  hlsUrl: string | null;
  youtubeVideoId: string | null;
  thumbnail: string | null;
}

export interface PlaylistPosition {
  kind: "video" | "break";
  /** Index of the video playing, or of the video the break follows. */
  index: number;
  entry: PlaylistEntry;
  /** The video that plays next (after this video, or after this break). */
  next: PlaylistEntry;
  /** When this video or break started and ends, in epoch milliseconds. */
  startMs: number;
  endMs: number;
  elapsedSeconds: number;
  remainingSeconds: number;
}

export interface PlaylistSlot {
  kind: "video" | "break";
  entry: PlaylistEntry;
  startMs: number;
  endMs: number;
}

/** Only videos with a known length can sit on the clock. */
export const playable = (entries: PlaylistEntry[]): PlaylistEntry[] =>
  entries.filter((e) => e.durationSeconds > 0 && (e.hlsUrl || e.youtubeVideoId));

/** Length of one full pass through the playlist, in seconds. */
export function loopSeconds(entries: PlaylistEntry[], breakSeconds: number): number {
  const list = playable(entries);
  return list.reduce((n, e) => n + e.durationSeconds + Math.max(0, breakSeconds), 0);
}

/** What is on at `nowMs`. Null when the playlist has nothing playable. */
export function positionAt(
  entries: PlaylistEntry[],
  breakSeconds: number,
  startedAtMs: number,
  nowMs: number
): PlaylistPosition | null {
  const list = playable(entries);
  const gap = Math.max(0, breakSeconds);
  const loopMs = loopSeconds(list, gap) * 1000;
  if (loopMs <= 0) return null;

  const since = Math.max(0, nowMs - startedAtMs);
  const loopStart = startedAtMs + Math.floor(since / loopMs) * loopMs;
  let cursor = loopStart;
  for (let i = 0; i < list.length; i++) {
    const entry = list[i];
    const next = list[(i + 1) % list.length];
    const videoEnd = cursor + entry.durationSeconds * 1000;
    const slotEnd = videoEnd + gap * 1000;
    if (nowMs < videoEnd) return make("video", i, entry, next, cursor, videoEnd, nowMs);
    if (nowMs < slotEnd) return make("break", i, entry, next, videoEnd, slotEnd, nowMs);
    cursor = slotEnd;
  }
  // Rounding at the very end of a loop: treat it as the top of the next one.
  return make("video", 0, list[0], list[1 % list.length], cursor, cursor + list[0].durationSeconds * 1000, nowMs);
}

function make(
  kind: "video" | "break",
  index: number,
  entry: PlaylistEntry,
  next: PlaylistEntry,
  startMs: number,
  endMs: number,
  nowMs: number
): PlaylistPosition {
  return {
    kind,
    index,
    entry,
    next,
    startMs,
    endMs,
    elapsedSeconds: Math.max(0, Math.floor((nowMs - startMs) / 1000)),
    remainingSeconds: Math.max(0, Math.ceil((endMs - nowMs) / 1000)),
  };
}

/** Everything airing between `fromMs` and `untilMs`, for the guide. */
export function slotsBetween(
  entries: PlaylistEntry[],
  breakSeconds: number,
  startedAtMs: number,
  fromMs: number,
  untilMs: number,
  limit = 200
): PlaylistSlot[] {
  const out: PlaylistSlot[] = [];
  let at = fromMs;
  while (at < untilMs && out.length < limit) {
    const p = positionAt(entries, breakSeconds, startedAtMs, at);
    if (!p || p.endMs <= at) break;
    out.push({ kind: p.kind, entry: p.kind === "break" ? p.next : p.entry, startMs: p.startMs, endMs: p.endMs });
    at = p.endMs;
  }
  return out;
}
