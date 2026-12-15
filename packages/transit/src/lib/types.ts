import type { Category } from "./theme";

export interface User {
  id: string;
  email: string;
  display_name?: string | null;
  plan?: string | null;
}

export interface ShowCard {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  category: Category;
  poster_url: string | null;
  banner_url: string | null;
  image_url: string | null;
  free_episodes: number | null;
  coin_price: number;
  featured_rank: number | null;
  tags: string[];
  hidden_gem: boolean;
  episode_count: number;
}

export interface Home {
  carousel: ShowCard[];
  featured: ShowCard[];
  mustSees: ShowCard[];
  trending: ShowCard[];
  newReleases: ShowCard[];
  hiddenGems: ShowCard[];
  shelves: Array<{ id: Category; name: string; shows: ShowCard[] }>;
  genreShelves?: Array<{ id: string; name: string; shows: ShowCard[] }>;
}

export interface BrowsePage {
  shows: ShowCard[];
  page: number;
  pages: number;
  total: number;
}

export interface Episode {
  id: string;
  title: string | null;
  description?: string | null;
  hls_url: string | null;
  youtube_video_id?: string | null;
  thumbnail_url: string | null;
  duration_seconds: number | null;
  is_vertical: boolean | null;
  episode_index: number | null;
  locked: boolean;
  coin_price: number | null;
}

export interface FeedItem extends Episode {
  show_id: string;
  show_slug: string;
  show_title: string;
  category: Category;
  free_episodes: number | null;
}

export interface ShowPage {
  show: ShowCard;
  episodes: Episode[];
  /** The Influence TV channel the show comes from. */
  channel: { name: string; slug: string; logo_url: string | null } | null;
  moreFromChannel: ShowCard[];
  recommended: ShowCard[];
}

export interface EpisodePage {
  episode: Episode & { show_id: string | null; show_slug: string | null; show_title: string | null };
  nextEpisodeId: string | null;
}

export interface CoinPack {
  id: string;
  coins: number;
  bonus: number;
  cents: number;
  storeProductId: string;
}

export interface TransitConfig {
  categories: Array<{ id: Category; name: string }>;
  coinPacks: CoinPack[];
  pass: Record<"weekly" | "monthly" | "yearly", { name: string; cents: number; storeProductId: string }>;
  adUnlocksPerDay: number;
  dailyBonusCoins: number;
  adRewardCoins?: number;
  adRewardsPerDay?: number;
  checkInCoins?: number[];
  webCheckout: boolean;
}

export interface Wallet {
  coins: number;
  bonusAvailable: boolean;
  pass: { plan: string; source: string; current_period_end: string; cancel_at_period_end: boolean } | null;
  adUnlocksLeft: number;
  /** Rewarded ads that still pay coins today, and what each pays. */
  adRewardsLeft?: number;
  adRewardCoins?: number;
  /** The 7-day check-in. */
  checkIn?: { coins: number[]; daysDone: number; claimedToday: boolean; nextDay: number | null };
}

export const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`;

export function minutes(seconds?: number | null): string {
  if (!seconds) return "";
  const m = Math.max(1, Math.round(seconds / 60));
  return `${m} min`;
}
