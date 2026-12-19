export type EventPhase = "upcoming" | "live" | "ended";

export interface EventSeller {
  id: string;
  name: string;
  avatarUrl: string | null;
  role: "host" | "guest";
  blurb: string | null;
}

export interface EventCard {
  id: string;
  slug: string;
  title: string;
  tagline: string | null;
  coverUrl: string | null;
  kind: "launch" | "showcase" | "special";
  startsAt: string;
  endsAt: string;
  phase: EventPhase;
  featured: boolean;
  rsvpCount: number;
  channelSlug: string | null;
  path: string;
  sellers: EventSeller[];
  /** Studio only. */
  status?: "requested" | "approved" | "declined" | "cancelled";
  declineReason?: string | null;
  mine?: boolean;
}

export interface RunOfShowItem {
  minute: number;
  title: string;
  note?: string;
}

export interface EventDetail extends EventCard {
  description: string | null;
  runOfShow: RunOfShowItem[];
  channelName: string | null;
  url: string;
  calendar: { google: string; ics: string };
  shareText: string;
}

export interface EventProduct {
  id: string;
  title: string;
  thumbnailUrl: string | null;
  priceCents: number;
  compareAtPriceCents: number | null;
  isDigital: boolean;
  kind: string;
  bookId: string | null;
  sellerId: string;
  note: string | null;
}

export const KIND_LABEL: Record<EventCard["kind"], string> = {
  launch: "Launch night",
  showcase: "New seller showcase",
  special: "Special event",
};

/** "Thu, Jan 14 · 7:00 PM EST" in the viewer's own time zone. */
export function eventWhen(iso: string): string {
  const d = new Date(iso);
  const day = d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", timeZoneName: "short" });
  return `${day} · ${time}`;
}

/** Clock time of a run-of-show item. */
export function itemTime(startsAt: string, minute: number): string {
  return new Date(+new Date(startsAt) + minute * 60_000).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

/** Where to watch an event live. */
export const watchPath = (e: Pick<EventCard, "channelSlug">) => `/live/${e.channelSlug ?? "haggle-tv"}`;
