export type Category = "drama" | "motivation" | "business" | "cooking" | "faith";

export const CATEGORY: Record<Category, { name: string; color: string }> = {
  drama: { name: "Drama", color: "#FFB020" },
  motivation: { name: "Motivation", color: "#3DD6C4" },
  business: { name: "Business", color: "#5FB2FF" },
  cooking: { name: "Cooking", color: "#FF7A59" },
  faith: { name: "Faith", color: "#9B8CFF" },
};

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
  mustSees: ShowCard[];
  trending: ShowCard[];
  newReleases: ShowCard[];
  hiddenGems: ShowCard[];
  shelves: Array<{ id: Category; name: string; shows: ShowCard[] }>;
  genreShelves?: Array<{ id: string; name: string; shows: ShowCard[] }>;
}

export interface Episode {
  id: string;
  title: string | null;
  description?: string | null;
  hls_url: string | null;
  thumbnail_url: string | null;
  duration_seconds: number | null;
  is_vertical: boolean | null;
  episode_index: number;
  locked: boolean;
  coin_price: number | null;
}

export interface ShowPage {
  show: ShowCard;
  episodes: Episode[];
  /** The Influence TV channel the show comes from. */
  channel: { name: string; slug: string; logo_url: string | null } | null;
  moreFromChannel: ShowCard[];
  recommended: ShowCard[];
}

export interface Browse {
  shows: ShowCard[];
  page: number;
  pages: number;
  total: number;
  category: Category | null;
  tag: string | null;
}

export interface TransitConfig {
  categories: Array<{ id: Category; name: string }>;
  coinPacks: Array<{ id: string; coins: number; bonus: number; cents: number }>;
  pass: Record<"weekly" | "monthly" | "yearly", { name: string; cents: number }>;
  adUnlocksPerDay: number;
  dailyBonusCoins: number;
  webCheckout: boolean;
}

export interface Wallet {
  coins: number;
  bonusAvailable: boolean;
  pass: { plan: string; source: string; current_period_end: string; cancel_at_period_end: boolean } | null;
  adUnlocksLeft: number;
}

export interface User {
  id: string;
  email: string;
  display_name?: string | null;
}

export const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`;
export const minutes = (s?: number | null) => (s ? `${Math.max(1, Math.round(s / 60))} min` : "");
export const showHref = (slug: string) => `/drama/${slug}`;
export const episodeHref = (slug: string, n: number) => `/watch/${slug}/episode-${n}`;
