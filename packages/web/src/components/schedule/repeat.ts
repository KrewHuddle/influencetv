import { api } from "@/lib/api";

export type RepeatMode = "none" | "daily" | "weekdays" | "weekly";

/** Local midnight of a YYYY-MM-DD date. */
export const localDay = (ymd: string) => {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y, m - 1, d);
};
export const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes());

/**
 * The later start times for a repeating slot, after the first one. Worked out
 * in the viewer's own clock, so 7pm stays 7pm when the clocks change.
 */
export function occurrences(firstStart: Date, mode: RepeatMode, until: string): string[] {
  if (mode === "none" || !until) return [];
  const last = addDays(localDay(until), 1); // through the end of the until day
  const step = mode === "weekly" ? 7 : 1;
  const out: string[] = [];
  for (let d = addDays(firstStart, step); d < last && out.length < 200; d = addDays(d, step)) {
    if (mode === "weekdays" && (d.getDay() === 0 || d.getDay() === 6)) continue;
    out.push(d.toISOString());
  }
  return out;
}

/** Repeat a just-created slot. Returns a short result line for a toast. */
export async function repeatSlot(itemId: string, firstStart: Date, mode: RepeatMode, until: string): Promise<string | undefined> {
  const starts = occurrences(firstStart, mode, until);
  if (!starts.length) return undefined;
  const r = await api.post(`/api/schedule/${itemId}/repeat`, { starts });
  const { created = 0, skipped = 0 } = r.data?.data ?? {};
  return `Repeated ${created} more time${created === 1 ? "" : "s"}${skipped ? `, ${skipped} skipped (time already taken)` : ""}`;
}
