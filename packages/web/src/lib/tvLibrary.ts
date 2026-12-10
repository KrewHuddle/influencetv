// The TV pages' Continue Watching and resume points, kept in this browser
// (the TV's web view). Mirrors packages/firetv/src/lib/progress.ts.

const RESUME = "itv.tv.resume";
const RECENT = "itv.tv.recent";

export interface RecentVideo {
  id: string;
  title: string;
  thumbnail_url?: string | null;
  subtitle?: string | null;
  duration: number;
  position: number;
  at: number;
}

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full or unavailable */
  }
}

export function resumeAt(id: string): number {
  return read<Record<string, number>>(RESUME, {})[id] ?? 0;
}

/** Save where a video got to; finished (or barely started) ones drop off. */
export function saveProgress(v: Omit<RecentVideo, "at">) {
  const unfinished = v.position >= 10 && (v.duration <= 0 || v.position < v.duration - 30);
  const resume = read<Record<string, number>>(RESUME, {});
  if (unfinished) resume[v.id] = Math.floor(v.position);
  else delete resume[v.id];
  write(RESUME, resume);

  const rest = read<RecentVideo[]>(RECENT, []).filter((r) => r.id !== v.id);
  write(RECENT, (unfinished ? [{ ...v, at: Date.now() }, ...rest] : rest).slice(0, 20));
}

export function continueWatching(): RecentVideo[] {
  return read<RecentVideo[]>(RECENT, []);
}
