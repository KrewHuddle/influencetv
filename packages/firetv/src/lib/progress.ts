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
