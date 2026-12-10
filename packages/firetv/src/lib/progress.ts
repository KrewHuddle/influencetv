import AsyncStorage from "@react-native-async-storage/async-storage";

// Resume positions for on-demand videos, newest first, capped so it never grows.
const KEY = "apex_tv_progress";
const MAX = 50;

type Entry = [videoId: string, seconds: number];

async function read(): Promise<Entry[]> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Entry[]) : [];
  } catch {
    return [];
  }
}

export async function getResumePosition(videoId: string): Promise<number> {
  const entries = await read();
  return entries.find(([id]) => id === videoId)?.[1] ?? 0;
}

export async function saveResumePosition(videoId: string, seconds: number): Promise<void> {
  const rest = (await read()).filter(([id]) => id !== videoId);
  // seconds <= 0 clears the entry (video finished).
  const next = seconds > 0 ? [[videoId, Math.floor(seconds)] as Entry, ...rest] : rest;
  try {
    await AsyncStorage.setItem(KEY, JSON.stringify(next.slice(0, MAX)));
  } catch {
    /* best effort */
  }
}

// Continue Watching: what was being watched, for the Home row.
const RECENT_KEY = "apex_tv_recent";

export interface RecentVideo {
  id: string;
  title: string;
  thumbnail_url?: string | null;
  subtitle?: string | null;
  duration: number;
  position: number;
  at: number;
}

async function readRecent(): Promise<RecentVideo[]> {
  try {
    const raw = await AsyncStorage.getItem(RECENT_KEY);
    return raw ? (JSON.parse(raw) as RecentVideo[]) : [];
  } catch {
    return [];
  }
}

/** Remember a video part-watched; finished (or barely started) ones drop off. */
export async function saveRecent(v: Omit<RecentVideo, "at">): Promise<void> {
  const rest = (await readRecent()).filter((r) => r.id !== v.id);
  const unfinished = v.position >= 10 && (v.duration <= 0 || v.position < v.duration - 30);
  const next = unfinished ? [{ ...v, at: Date.now() }, ...rest] : rest;
  try {
    await AsyncStorage.setItem(RECENT_KEY, JSON.stringify(next.slice(0, 20)));
  } catch {
    /* best effort */
  }
}

export async function getContinueWatching(): Promise<RecentVideo[]> {
  return readRecent();
}
