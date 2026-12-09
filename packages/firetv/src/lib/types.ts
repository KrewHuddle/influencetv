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
  is_patron_exclusive?: boolean;
}

/** Shape differs between the Redis cache and the DB fallback — both optional. */
export interface NowPlaying {
  title: string;
  thumbnail?: string | null;
  elapsedSeconds?: number;
  remainingSeconds?: number;
  endTime?: string;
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

/** Launch mode: every viewer feature is free, so nothing is behind the paywall. */
export const FREE_ACCESS = true;

export function isPaidPlan(plan: string | null | undefined): boolean {
  if (FREE_ACCESS) return true;
  return plan === "premium" || plan === "ultra";
}
