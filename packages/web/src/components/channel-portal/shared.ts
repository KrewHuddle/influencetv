export type ChannelAccess = "owner" | "manager" | "staff";

export interface PortalChannel {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  genre: string | null;
  status: "active" | "offline" | "maintenance" | "error";
  artwork_url: string | null;
  banner_url: string | null;
  viewer_count: number;
  requires_premium: boolean;
  mode?: "live" | "on_demand" | "playlist";
  review_status?: "draft" | "submitted" | "approved";
  suspended_at?: string | null;
  suspension_reason?: "non_payment" | "content" | "terms" | "other" | null;
  suspension_note?: string | null;
  plan?: "partner" | "pro" | "plus";
  payment_failed_at?: string | null;
  /** Run by Influence TV itself: every feature, no plan. */
  is_network?: boolean;
  is_main?: boolean;
  access?: ChannelAccess;
}

export interface LibraryVideo {
  id: string;
  title: string | null;
  status: "uploading" | "processing" | "ready" | "scheduled" | "failed" | "rejected";
  /** Waiting to be released: when it goes out, if a time is set. */
  release_at?: string | null;
  rejection_reason: string | null;
  duration_seconds: number | null;
  thumbnail_url: string | null;
  uploaded_by: string | null;
  created_at: string;
  /** Set for titles imported from YouTube (played through YouTube's player). */
  youtube_video_id?: string | null;
  youtube_channel_title?: string | null;
  /** The YouTube video an uploaded file replaced. */
  replaced_youtube_id?: string | null;
  /** Set while a file is replacing the YouTube version. */
  replacing_since?: string | null;
  replace_error?: string | null;
  /** A YouTube title that also has its original file (channels air the file). */
  has_file?: boolean;
  show_id?: string | null;
  show_title?: string | null;
  season_number?: number | null;
  episode_number?: number | null;
}

/** One video found at a pasted YouTube link. */
export interface YouTubeCandidate {
  youtubeVideoId: string;
  title: string;
  channelTitle: string | null;
  thumbnailUrl: string | null;
  durationSeconds: number | null;
  embeddable: boolean;
  reason?: string;
  alreadyInLibrary: boolean;
}

export interface YouTubeLookupResult {
  kind: "video" | "playlist" | "channel";
  sourceTitle: string | null;
  videos: YouTubeCandidate[];
  truncated: boolean;
  needsDuration: boolean;
}

/**
 * Message from the API's `{ error: { message, details } }` envelope. Validation
 * errors carry `details` as `{ field: [messages] }`; prefer the first of those
 * over the generic "Validation failed".
 */
export function apiError(err: unknown, fallback: string): string {
  const e = err as {
    response?: { data?: { error?: { message?: string; details?: Record<string, string[]> } } };
  };
  const error = e?.response?.data?.error;
  const details = error?.details;
  if (details && typeof details === "object") {
    const first = Object.values(details).find((m) => Array.isArray(m) && m.length > 0);
    if (first) return first[0];
  }
  if (error?.message) return error.message;
  // Errors raised in the browser (e.g. a file over the size limit) carry their own message.
  if (!e?.response && err instanceof Error && !/^Network Error$/i.test(err.message)) return err.message;
  return fallback;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Date → value for <input type="datetime-local"> in the viewer's time zone. */
export function toLocalInput(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Date → value for <input type="date"> in the viewer's time zone. */
export function toLocalDate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function formatClock(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString([], {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function formatLength(seconds: number | null | undefined): string {
  if (!seconds) return "";
  const m = Math.round(seconds / 60);
  if (m < 1) return `${seconds}s`;
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m} min`;
}

export const selectClass =
  "w-full border border-itv-border bg-itv-surface2 px-3 py-2 text-sm outline-none focus:ring-1 focus:ring-itv-accent";
export const fieldLabelClass =
  "mb-1.5 block text-xs font-medium uppercase tracking-wide text-itv-muted";
