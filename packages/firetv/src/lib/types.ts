export interface Channel {
  id: string;
  name: string;
  slug: string;
  genre?: string | null;
  status: string;
  number?: number;
  thumbnail_url?: string | null;
  banner_url?: string | null;
  description?: string | null;
  hls_output_url?: string | null;
  viewer_count?: number | null;
  requires_premium?: boolean;
  current_show?: string | null;
}

export interface GuideItem {
  id: string;
  title: string;
  start_time: string;
  end_time: string;
}

export interface GuideChannel {
  id: string;
  name: string;
  slug: string;
  status: string;
  number?: number;
  items?: GuideItem[];
}

export interface VideoSummary {
  id: string;
  title: string;
  thumbnail_url?: string | null;
  duration_seconds?: number | null;
  genre?: string | null;
  is_premium?: boolean;
  is_patron?: boolean;
  creator_name?: string | null;
}

export interface VideoDetail extends VideoSummary {
  description?: string | null;
  hls_url: string | null;
  /** Set for titles imported from YouTube: played with YouTubeTVPlayer. */
  youtube_video_id?: string | null;
  youtube_channel_title?: string | null;
  is_patron_exclusive?: boolean;
}

/** Shape differs between the Redis cache and the DB fallback — both optional. */
export interface NowPlaying {
  title: string;
  thumbnail?: string | null;
  /** Set when the current slot is a YouTube title. */
  youtubeVideoId?: string | null;
  elapsedSeconds?: number;
  remainingSeconds?: number;
  endTime?: string;
}

/**
 * A channel is on air when something is scheduled right now. Status alone
 * isn't enough: an "active" channel with an empty schedule has nothing to show.
 */
export function isOnAir(c: Pick<Channel, "current_show">): boolean {
  return Boolean(c.current_show);
}

export function formatDuration(totalSeconds: number | null | undefined): string {
  if (!totalSeconds || totalSeconds <= 0) return "";
  const s = Math.floor(totalSeconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}

export function isPaidPlan(plan: string | null | undefined): boolean {
  return plan === "premium" || plan === "ultra";
}
