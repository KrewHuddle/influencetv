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
  /** Fills itself with short videos (Transit TV): watched as a feed, not a stream. */
  is_feed?: boolean;
  /** "live" (scheduled), "playlist" (loops a list) or "on_demand" (no stream). */
  mode?: string | null;
  is_main?: boolean;
}

/** The network's main channel: what Home plays at the top. */
export const MAIN_SLUG = "influence-tv";

/** The Transit TV channel, seeded by migration 037. */
export const TRANSIT_SLUG = "transit-tv";

export interface ShowSummary {
  id: string;
  title: string;
  slug: string;
  description?: string | null;
  genre?: string | null;
  poster_url?: string | null;
  banner_url?: string | null;
  /** Poster, else banner, else the first episode's thumbnail. */
  image_url?: string | null;
  channel_name?: string | null;
  episode_count?: number;
}

export interface Episode {
  id: string;
  title: string;
  description?: string | null;
  thumbnail_url?: string | null;
  duration_seconds?: number | null;
  episode_number?: number | null;
  is_premium?: boolean;
  youtube_video_id?: string | null;
}

export interface Season {
  id: string;
  number: number;
  title: string | null;
  episodes: Episode[];
}

export interface ShowDetail extends ShowSummary {
  seasons: Season[];
  /** Episodes not in any season. */
  episodes: Episode[];
}

export interface FeedItem {
  id: string;
  title: string;
  description?: string | null;
  hls_url: string | null;
  youtube_video_id?: string | null;
  thumbnail_url?: string | null;
  duration_seconds?: number | null;
  show_title?: string | null;
  season_number?: number | null;
  episode_number?: number | null;
  from_channel_name?: string | null;
}

/** "S1 · E3", "E3", or "" — for episode labels. */
export function episodeLabel(season?: number | null, episode?: number | null): string {
  const parts = [season ? `S${season}` : null, episode ? `E${episode}` : null].filter(Boolean);
  return parts.join(" \u00B7 ");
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
  /** Hosted on YouTube: plays in YouTube's own player. */
  youtube_video_id?: string | null;
  channel_name?: string | null;
  channel_slug?: string | null;
  is_vertical?: boolean | null;
}

export interface VideoDetail extends VideoSummary {
  description?: string | null;
  hls_url: string | null;
  is_patron_exclusive?: boolean;
  youtube_channel_title?: string | null;
  episode?: {
    showTitle: string;
    showSlug: string;
    seasonNumber: number | null;
    episodeNumber: number | null;
  } | null;
}

/** Shape differs between the Redis cache and the DB fallback — both optional. */
export interface NowPlaying {
  title: string;
  thumbnail?: string | null;
  elapsedSeconds?: number;
  remainingSeconds?: number | null;
  endTime?: string;
  /** A YouTube title in the schedule: played in YouTube's player, joined midway. */
  youtubeVideoId?: string | null;
  /** A playlist channel's current file, joined midway. */
  hlsUrl?: string | null;
  /** Changes each time the programme changes. */
  key?: string;
  adBreak?: boolean;
  nextTitle?: string;
  /** During a live channel's ad break: what plays, for the "Ad 1 of 3" counter. */
  pod?: Array<{ kind: "ad" | "promo"; advertiserName: string | null; startsAt: string; durationSeconds: number }>;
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
