// Pure helpers for Haggle TV events (no database, no environment), so they can be tested on their own.

export type EventPhase = "upcoming" | "live" | "ended";
export type ReminderKind = "day" | "hour" | "start";

export interface RunOfShowItem {
  minute: number;
  title: string;
  note?: string;
}

/** Where an approved event is right now. */
export function eventPhase(startsAt: Date, endsAt: Date, now = new Date()): EventPhase {
  if (now < startsAt) return "upcoming";
  if (now < endsAt) return "live";
  return "ended";
}

/**
 * Which reminder is due for one RSVP, if any. Each goes once; a later one
 * replaces an earlier one that was missed (no "tomorrow" email an hour out).
 *  - day:   within 24 hours of the start (sent while more than an hour is left)
 *  - hour:  within the last hour (sent while more than 2 minutes are left)
 *  - start: from the start until 30 minutes in
 */
export function dueReminder(
  startsAt: Date,
  sent: { day: boolean; hour: boolean; start: boolean },
  rsvpAt: Date,
  now = new Date()
): ReminderKind | null {
  const ms = startsAt.getTime() - now.getTime();
  const MIN = 60_000;
  if (ms <= 0) return !sent.start && ms > -30 * MIN ? "start" : null;
  if (ms <= 60 * MIN) {
    // Someone who RSVPs 10 minutes out doesn't need an "in an hour" alert.
    if (sent.hour || sent.start || ms <= 2 * MIN) return null;
    return startsAt.getTime() - rsvpAt.getTime() > 5 * MIN ? "hour" : null;
  }
  if (ms <= 24 * 60 * MIN) {
    if (sent.day || sent.hour || sent.start) return null;
    // RSVPs made inside the last day already know it's soon.
    return startsAt.getTime() - rsvpAt.getTime() > 23 * 60 * MIN ? "day" : null;
  }
  return null;
}

/** URL-safe slug from a title, with a short suffix so it's unique. */
export function eventSlug(title: string, suffix: string): string {
  const base = title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return `${base || "event"}-${suffix.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 6)}`;
}

/** Clean a run of show from the client: up to 20 items, in time order, minutes 0–720. */
export function cleanRunOfShow(v: unknown): RunOfShowItem[] {
  if (!Array.isArray(v)) return [];
  const out: RunOfShowItem[] = [];
  for (const raw of v.slice(0, 20)) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const minute = Math.round(Number(r.minute));
    const title = typeof r.title === "string" ? r.title.trim().slice(0, 120) : "";
    if (!Number.isFinite(minute) || minute < 0 || minute > 720 || !title) continue;
    const note = typeof r.note === "string" && r.note.trim() ? r.note.trim().slice(0, 300) : undefined;
    out.push(note ? { minute, title, note } : { minute, title });
  }
  return out.sort((a, b) => a.minute - b.minute);
}

const icsText = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
const icsTime = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
/** Fold lines longer than 75 octets, as the calendar format requires. */
const fold = (line: string) => {
  const parts: string[] = [];
  let rest = line;
  while (rest.length > 74) {
    parts.push(rest.slice(0, 74));
    rest = " " + rest.slice(74);
  }
  parts.push(rest);
  return parts.join("\r\n");
};

/** A calendar invite (.ics) for one event, with a 1-hour alarm. */
export function eventIcs(e: { id: string; title: string; tagline?: string | null; startsAt: Date; endsAt: Date; url: string }, now = new Date()): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Influence TV Network//Haggle TV Events//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${e.id}@haggle.influencetvnetwork.com`,
    `DTSTAMP:${icsTime(now)}`,
    `DTSTART:${icsTime(e.startsAt)}`,
    `DTEND:${icsTime(e.endsAt)}`,
    `SUMMARY:${icsText(e.title)}`,
    `DESCRIPTION:${icsText(`${e.tagline ? e.tagline + "\n\n" : ""}Watch live on Haggle TV: ${e.url}`)}`,
    `URL:${e.url}`,
    `LOCATION:${icsText(e.url)}`,
    "BEGIN:VALARM",
    "TRIGGER:-PT1H",
    "ACTION:DISPLAY",
    `DESCRIPTION:${icsText(e.title)} starts in 1 hour`,
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return lines.map(fold).join("\r\n") + "\r\n";
}

/** A Google Calendar "add event" link. */
export function googleCalendarUrl(e: { title: string; tagline?: string | null; startsAt: Date; endsAt: Date; url: string }): string {
  const q = new URLSearchParams({
    action: "TEMPLATE",
    text: e.title,
    dates: `${icsTime(e.startsAt)}/${icsTime(e.endsAt)}`,
    details: `${e.tagline ? e.tagline + "\n\n" : ""}Watch live on Haggle TV: ${e.url}`,
    location: e.url,
  });
  return `https://calendar.google.com/calendar/render?${q.toString()}`;
}

/** Ready-to-post social copy for the Marketing Bot. */
export function eventPromoText(
  e: { title: string; tagline?: string | null; startsAt: Date; url: string; sellers: string[] },
  timeZone = "America/New_York"
): string {
  const when = e.startsAt.toLocaleString("en-US", {
    timeZone,
    weekday: "long",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
  const who = e.sellers.length ? ` with ${listNames(e.sellers)}` : "";
  const tag = e.tagline?.trim() ? ` ${/[.!?]$/.test(e.tagline.trim()) ? e.tagline.trim() : e.tagline.trim() + "."}` : "";
  return `${e.title}${who}, live on Haggle TV ${when}.${tag} RSVP free for a reminder: ${e.url}`;
}

const listNames = (n: string[]) => (n.length <= 2 ? n.join(" and ") : `${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`);
