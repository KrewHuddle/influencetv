// Where to send someone after they sign in, kept across the sign-up, email
// confirmation and Google round trips (which can open a new tab). Only paths
// on this site are accepted, and it expires after a day.

const KEY = "itv_next";
const DAY_MS = 24 * 60 * 60 * 1000;

const safe = (p: string | null | undefined): p is string => !!p && p.startsWith("/") && !p.startsWith("//") && !p.startsWith("/\\");

export function rememberNext(path: string): void {
  if (!safe(path)) return;
  try {
    localStorage.setItem(KEY, JSON.stringify({ path, at: Date.now() }));
  } catch {
    // storage unavailable: the person just lands on the home page
  }
}

/** The remembered path (once), or `fallback`. A ?next= on the current page wins. */
export function takeNext(fallback: string): string {
  try {
    const fromUrl = new URLSearchParams(window.location.search).get("next");
    const raw = localStorage.getItem(KEY);
    localStorage.removeItem(KEY);
    if (safe(fromUrl)) return fromUrl;
    if (raw) {
      const { path, at } = JSON.parse(raw) as { path?: string; at?: number };
      if (safe(path) && typeof at === "number" && Date.now() - at < DAY_MS) return path;
    }
  } catch {
    // ignore
  }
  return fallback;
}

/** On a sign-in or sign-up page: keep its ?next= for after the round trip. */
export function keepNextFromUrl(): void {
  try {
    const n = new URLSearchParams(window.location.search).get("next");
    if (safe(n)) rememberNext(n);
  } catch {
    // ignore
  }
}
