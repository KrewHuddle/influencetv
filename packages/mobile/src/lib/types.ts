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
  current_show?: string | null;
  is_main?: boolean;
  mode?: string | null;
  /** Fills itself with short videos (Transit TV): watched as a feed. */
  is_feed?: boolean;
}

export interface VideoSummary {
  id: string;
  title: string;
  thumbnail_url?: string | null;
  duration_seconds?: number | null;
  genre?: string | null;
  description?: string | null;
  youtube_video_id?: string | null;
  is_vertical?: boolean | null;
  is_premium?: boolean;
  creator_name?: string | null;
  channel_name?: string | null;
  channel_slug?: string | null;
}

export interface VideoDetail extends VideoSummary {
  hls_url: string | null;
  youtube_channel_title?: string | null;
  episode?: {
    showTitle: string;
    showSlug: string;
    seasonNumber: number | null;
    episodeNumber: number | null;
  } | null;
}

/** What a channel is airing now (GET /api/channels/:id/now-playing). */
export interface NowPlaying {
  videoId?: string | null;
  title: string;
  hlsUrl?: string | null;
  youtubeVideoId?: string | null;
  thumbnail?: string | null;
  elapsedSeconds?: number;
  remainingSeconds?: number | null;
  playlist?: boolean;
  adBreak?: boolean;
  key?: string;
  nextTitle?: string;
}

export interface ShowSummary {
  id: string;
  title: string;
  slug: string;
  description?: string | null;
  poster_url?: string | null;
  banner_url?: string | null;
  image_url?: string | null;
  channel_name?: string | null;
  channel_slug?: string | null;
  episode_count?: number;
}

export interface Episode {
  id: string;
  title: string;
  description?: string | null;
  thumbnail_url?: string | null;
  duration_seconds?: number | null;
  episode_number?: number | null;
  youtube_video_id?: string | null;
}

export interface ShowDetail extends ShowSummary {
  channel_slug?: string | null;
  seasons: { id: string; number: number; title: string | null; episodes: Episode[] }[];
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
  is_vertical?: boolean | null;
  show_title?: string | null;
  show_slug?: string | null;
  season_number?: number | null;
  episode_number?: number | null;
  from_channel_name?: string | null;
}

export interface Product {
  product_id: string;
  title: string;
  thumbnail_url?: string | null;
  base_price_cents: number;
  timestamp_seconds?: number | null;
  is_featured?: boolean;
}

export interface User {
  id: string;
  email: string;
  display_name?: string | null;
  plan?: string | null;
}

export function formatDuration(total?: number | null): string {
  if (!total || total <= 0) return "";
  const s = Math.floor(total);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

export function episodeLabel(season?: number | null, episode?: number | null): string {
  return [season ? `S${season}` : null, episode ? `E${episode}` : null].filter(Boolean).join(" · ");
}

export const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
