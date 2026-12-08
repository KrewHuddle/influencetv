// The share math for ad money. No imports, so it can be tested on its own.

/** Share of ad money a channel keeps: 50% if it pays to be on the platform, else 40%. */
export const PAYING_SHARE = 50;
export const FREE_SHARE = 40;
export const sharePercent = (c: { is_paying: boolean; ad_share_percent: number | null }): number =>
  c.ad_share_percent ?? (c.is_paying ? PAYING_SHARE : FREE_SHARE);

export interface ChannelShare {
  channelId: string;
  percent: number;
  cents: number;
}

/**
 * Split an invoice amount between channels by where the money was earned.
 * `earnedByChannel` maps channel → the part of `amountCents` earned there
 * (it may sum to less than the total: the rest was earned nowhere in
 * particular and stays with the network).
 */
export function splitShares(
  earnedByChannel: { channelId: string; cents: number; percent: number }[]
): ChannelShare[] {
  return earnedByChannel
    .filter((e) => e.cents > 0 && e.percent > 0)
    .map((e) => ({
      channelId: e.channelId,
      percent: e.percent,
      cents: Math.floor((e.cents * e.percent) / 100),
    }));
}

/** Scale per-channel revenue so it adds up to exactly the invoiced amount. */
export function apportion(amountCents: number, raw: { channelId: string; revenue: number }[]) {
  const total = raw.reduce((n, r) => n + r.revenue, 0);
  if (total <= 0) return [] as { channelId: string; cents: number }[];
  return raw.map((r) => ({ channelId: r.channelId, cents: Math.floor((amountCents * r.revenue) / total) }));
}
