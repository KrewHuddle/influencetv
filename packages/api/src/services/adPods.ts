/**
 * Where to break a long show for ads (Tubi-style mid-roll pods).
 *
 * Breaks aim for every `everySeconds` (about 12 minutes) and snap to the
 * nearest natural pause (a quiet moment found when the video was processed)
 * within two minutes of that mark. No break in the first or last five minutes.
 */
export const MIDROLL_EVERY_SECONDS = 12 * 60;
const SNAP_SECONDS = 120;
const EDGE_SECONDS = 5 * 60;

export function midrollPoints(durationSeconds: number, cues: number[] | null | undefined, everySeconds = MIDROLL_EVERY_SECONDS): number[] {
  if (!durationSeconds || everySeconds <= 0 || durationSeconds < everySeconds + EDGE_SECONDS) return [];
  const sorted = [...(cues ?? [])].filter((c) => Number.isFinite(c)).sort((a, b) => a - b);
  const out: number[] = [];
  let last = 0;
  for (let target = everySeconds; target <= durationSeconds - EDGE_SECONDS; target += everySeconds) {
    let best = target;
    let bestGap = SNAP_SECONDS + 1;
    for (const c of sorted) {
      const gap = Math.abs(c - target);
      if (gap < bestGap) {
        best = c;
        bestGap = gap;
      }
    }
    const at = Math.round(bestGap <= SNAP_SECONDS ? best : target);
    if (at - last >= EDGE_SECONDS && at <= durationSeconds - EDGE_SECONDS) {
      out.push(at);
      last = at;
    }
  }
  return out;
}
