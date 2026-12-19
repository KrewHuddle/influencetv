// The network's rate card. One place for every price the site sells, so the
// Advertise page, channel plans and Stripe all agree.

export type ChannelPlan = "partner" | "pro" | "plus";
export type SponsorPackage = "show" | "channel" | "network";

export const CHANNEL_PLANS: Record<ChannelPlan, {
  name: string;
  monthlyCents: number;
  adSharePercent: number;
  lookupKey: string | null;
  features: string[];
}> = {
  partner: {
    name: "Partner",
    monthlyCents: 0,
    adSharePercent: 40,
    lookupKey: null,
    features: ["Playlist channel and on-demand", "Network approval", "Keep 40% of ad money"],
  },
  pro: {
    name: "Channel Pro",
    monthlyCents: 9900,
    adSharePercent: 50,
    lookupKey: "channel_pro_monthly",
    features: ["Live channel and scheduler", "Haggle TV shopping", "Sell your own sponsors", "Keep 50% of ad money"],
  },
  plus: {
    name: "Channel Plus",
    monthlyCents: 24900,
    adSharePercent: 50,
    lookupKey: "channel_plus_monthly",
    features: ["Everything in Pro", "24/7 live playout", "Priority placement on the home page and TV apps", "More storage", "Keep 50% of ad money"],
  },
};

export const SPONSOR_PACKAGES: Record<SponsorPackage, {
  name: string;
  monthlyCents: number;
  lookupKey: string;
  needsChannel: boolean;
  needsShow: boolean;
  features: string[];
}> = {
  show: {
    name: "Show sponsor",
    monthlyCents: 50000,
    lookupKey: "sponsor_show_monthly",
    needsChannel: true,
    needsShow: true,
    features: ["Your name on one show", "A 15-second spot in every episode"],
  },
  channel: {
    name: "Channel sponsor",
    monthlyCents: 150000,
    lookupKey: "sponsor_channel_monthly",
    needsChannel: true,
    needsShow: false,
    features: ["Your spot in every break on one channel", "Your logo on the channel page"],
  },
  network: {
    name: "Network presenting sponsor",
    monthlyCents: 300000,
    lookupKey: "sponsor_network_monthly",
    needsChannel: false,
    needsShow: false,
    features: ["“Influence TV, presented by …”", "The first spot in every break", "Home page placement", "One sponsor at a time"],
  },
};

/** Pay-per-view spots: price per 1,000 views, and the smallest order. */
export const VIEWS = { cpmCents: 2000, minCents: 25000, maxImpressions: 5_000_000 };
export const viewsPriceCents = (impressions: number) => Math.round((impressions / 1000) * VIEWS.cpmCents);

export const WHITELABEL = {
  embed: { name: "Embed", monthlyCents: 29900, setupCents: 0, lookupKey: "whitelabel_embed_monthly",
    features: ["Your player and live channel on your website", "Run it all from your portal"] },
  apps: { name: "Branded apps", monthlyCents: 79900, setupCents: 250000, lookupKey: "whitelabel_apps_monthly",
    setupLookupKey: "whitelabel_apps_setup",
    features: ["Your own Fire TV, Roku, iPhone and Android apps", "Your brand, our back end"] },
  // You keep 100% of ads you sell; the network takes 30% of ads it sells into your apps.
  networkAdCutPercent: 30,
} as const;

/** Every recurring or fixed price the site needs in Stripe, by lookup key. */
export const CATALOG: Array<{ lookupKey: string; product: string; cents: number; monthly: boolean; interval?: "week" | "month" | "year" }> = [
  { lookupKey: "channel_pro_monthly", product: "Influence TV Channel Pro", cents: 9900, monthly: true },
  { lookupKey: "channel_plus_monthly", product: "Influence TV Channel Plus", cents: 24900, monthly: true },
  { lookupKey: "sponsor_show_monthly", product: "Show Sponsorship", cents: 50000, monthly: true },
  { lookupKey: "sponsor_channel_monthly", product: "Channel Sponsorship", cents: 150000, monthly: true },
  { lookupKey: "sponsor_network_monthly", product: "Network Presenting Sponsorship", cents: 300000, monthly: true },
  { lookupKey: "whitelabel_embed_monthly", product: "Influence TV Embed", cents: 29900, monthly: true },
  { lookupKey: "whitelabel_apps_monthly", product: "Influence TV Branded Apps", cents: 79900, monthly: true },
  { lookupKey: "whitelabel_apps_setup", product: "Influence TV Branded Apps Setup", cents: 250000, monthly: false },
  { lookupKey: "transit_pass_weekly", product: "Transit Pass (weekly)", cents: 499, monthly: false, interval: "week" },
  { lookupKey: "transit_pass_monthly", product: "Transit Pass (monthly)", cents: 1499, monthly: true },
  { lookupKey: "transit_pass_yearly", product: "Transit Pass (yearly)", cents: 7999, monthly: false, interval: "year" },
];

// ── Transit TV app ──────────────────────────────────────────────────────────
// Coins unlock episodes past a show's free ones; the Transit Pass unlocks
// everything with no ads. In the phone apps these are sold through Apple and
// Google (their product ids below, set up the same in App Store Connect,
// Google Play and RevenueCat); on the web through Stripe.
export type TransitCategory = "drama" | "motivation" | "business" | "cooking" | "faith";
export type TransitPassPlan = "weekly" | "monthly" | "yearly";

export const TRANSIT = {
  categories: [
    { id: "drama", name: "Inspiring dramas" },
    { id: "motivation", name: "Motivation" },
    { id: "business", name: "Business in 5" },
    { id: "cooking", name: "Quick kitchen" },
    { id: "faith", name: "Daily faith" },
  ] as Array<{ id: TransitCategory; name: string }>,
  // Genres picked per show in the admin (Browse chips and genre rows).
  genres: [
    { id: "romance", name: "Romance" },
    { id: "marriage-family", name: "Marriage & Family" },
    { id: "second-chances", name: "Second Chances" },
    { id: "revenge", name: "Revenge & Betrayal" },
    { id: "rags-to-riches", name: "Rags to Riches" },
    { id: "comedy", name: "Comedy" },
    { id: "suspense", name: "Suspense" },
    { id: "faith-journey", name: "Faith Journey" },
    { id: "hustle", name: "Hustle & Grind" },
    { id: "real-talk", name: "Real Talk" },
  ] as Array<{ id: string; name: string }>,
  coinPacks: [
    { id: "coins_300", coins: 300, bonus: 0, cents: 299, storeProductId: "transittv.coins.300" },
    { id: "coins_600", coins: 600, bonus: 60, cents: 599, storeProductId: "transittv.coins.600" },
    { id: "coins_1200", coins: 1200, bonus: 200, cents: 1199, storeProductId: "transittv.coins.1200" },
    { id: "coins_2500", coins: 2500, bonus: 600, cents: 2499, storeProductId: "transittv.coins.2500" },
  ],
  pass: {
    weekly: { name: "Transit Pass — weekly", cents: 499, lookupKey: "transit_pass_weekly", storeProductId: "transittv.pass.weekly" },
    monthly: { name: "Transit Pass — monthly", cents: 1499, lookupKey: "transit_pass_monthly", storeProductId: "transittv.pass.monthly" },
    yearly: { name: "Transit Pass — yearly", cents: 7999, lookupKey: "transit_pass_yearly", storeProductId: "transittv.pass.yearly" },
  } as Record<TransitPassPlan, { name: string; cents: number; lookupKey: string; storeProductId: string }>,
  /** New dramas: this many free episodes and this price per episode after. */
  defaultFreeEpisodes: 6,
  defaultCoinPrice: 40,
  /** Episodes a viewer can unlock with one ad, per day. Only builds before 1.0.1 offer this. */
  adUnlocksPerDay: 5,
  /** Coins for each rewarded ad watched, and how many ads pay per day. */
  adRewardCoins: 10,
  adRewardsPerDay: 20,
  /** Daily check-in: coins for day 1 to 7 of a streak. Missing a day starts over at day 1. */
  checkInCoins: [5, 5, 10, 10, 15, 15, 30],
  /** First day's check-in, kept for builds before 1.0.1. */
  dailyBonusCoins: 5,
} as const;

export const coinPackById = (id: string) => TRANSIT.coinPacks.find((p) => p.id === id);
export const coinPackByStoreId = (id: string) => TRANSIT.coinPacks.find((p) => p.storeProductId === id);
/** Google Play reports subscriptions as "productId:basePlanId"; Apple sends the bare id. */
export const passPlanByStoreId = (id: string): TransitPassPlan | null => {
  const bare = id.split(":")[0];
  return (Object.entries(TRANSIT.pass) as Array<[TransitPassPlan, { storeProductId: string }]>).find(([, p]) => p.storeProductId === bare)?.[0] ?? null;
};

// ── Self-serve ads (advertisers set up and pay for their own campaigns) ─────
/** Price per 1,000 views by where the ad runs. */
export const SELF_SERVE_CPM_CENTS = { network: 2000, channel: 2500, show: 3000 } as const;
export type SelfServeTarget = keyof typeof SELF_SERVE_CPM_CENTS;
/** Smallest amount to start a campaign or add to one. */
export const SELF_SERVE_MIN_CENTS = 10000;
export const SELF_SERVE_MAX_CENTS = 5_000_000;

/**
 * Promoted product cards: per 1,000 card views, by where the card can show.
 * The channel whose show carried a card gets the usual ad share.
 */
export const PRODUCT_CARD_CPM_CENTS = { network: 800, channel: 1000, show: 1200 } as const;
export type ProductCardTarget = keyof typeof PRODUCT_CARD_CPM_CENTS;
export const PRODUCT_CARD_MIN_CENTS = 5000;
export const PRODUCT_CARD_MAX_CENTS = 1_000_000;
