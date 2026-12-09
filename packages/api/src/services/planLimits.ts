import { query } from "../config/database";
import { redisClient } from "../config/redis";
import { logger } from "../config/logger";
import { CHANNEL_PLANS, type ChannelPlan } from "../config/pricing";
import { forbidden, notFound } from "../middleware/errorHandler";

// What each channel plan includes.
//   Partner (free): a playlist or on-demand channel.
//   Pro:  a live channel with the scheduler and Go Live, Haggle shopping, and
//         selling its own sponsors. Gaps in its schedule show a "be right back"
//         card.
//   Plus: everything in Pro, gaps filled with videos so it is on 24/7, and
//         priority placement on the home page and TV apps.
// A network channel (run by Influence TV itself) has everything. A comped
// channel is on its comped plan (channels.plan already says so).

export type Feature = "live" | "haggle" | "sponsors" | "fill_gaps" | "spotlight";

const NEEDS: Record<Feature, Exclude<ChannelPlan, "partner">> = {
  live: "pro",
  haggle: "pro",
  sponsors: "pro",
  fill_gaps: "plus",
  spotlight: "plus",
};

const FEATURE_NAME: Record<Feature, string> = {
  live: "A live channel with the scheduler and Go Live",
  haggle: "Haggle TV shopping",
  sponsors: "Selling your own sponsors",
  fill_gaps: "24/7 playout",
  spotlight: "Home page placement",
};

const RANK: Record<ChannelPlan, number> = { partner: 0, pro: 1, plus: 2 };

export function planAllows(plan: ChannelPlan, isNetwork: boolean, feature: Feature): boolean {
  return isNetwork || RANK[plan] >= RANK[NEEDS[feature]];
}

/** Everything a channel's plan includes, for the studio and admin screens. */
export function featuresFor(plan: ChannelPlan, isNetwork: boolean): Record<Feature, boolean> {
  return Object.fromEntries(
    (Object.keys(NEEDS) as Feature[]).map((f) => [f, planAllows(plan, isNetwork, f)])
  ) as Record<Feature, boolean>;
}

/** SQL: true for channels whose plan puts them first on the home page and TV apps. */
export const SPOTLIGHT_SQL = (alias = "c") => `(${alias}.is_network OR ${alias}.plan = 'plus')`;

export async function channelPlan(channelId: string): Promise<{ plan: ChannelPlan; isNetwork: boolean; mode: string; slug: string }> {
  const { rows } = await query<{ plan: ChannelPlan; is_network: boolean; mode: string; slug: string }>(
    "SELECT plan, is_network, mode, slug FROM channels WHERE id = $1",
    [channelId]
  );
  if (!rows[0]) throw notFound("Channel not found");
  return { plan: rows[0].plan, isNetwork: rows[0].is_network, mode: rows[0].mode, slug: rows[0].slug };
}

/** Refuse unless the channel's plan includes the feature. */
export async function requireFeature(channelId: string, feature: Feature): Promise<void> {
  const c = await channelPlan(channelId);
  if (planAllows(c.plan, c.isNetwork, feature)) return;
  const needs = NEEDS[feature];
  throw forbidden(`${FEATURE_NAME[feature]} comes with ${CHANNEL_PLANS[needs].name}. Upgrade on the Plan & payouts tab.`, {
    code: "PLAN_REQUIRED",
    feature,
    needs,
  });
}

/**
 * Bring a channel in line with its plan. A channel that can no longer be a
 * live channel becomes a playlist channel (its 24-hour stream stops). Returns
 * true when something changed.
 */
export async function enforcePlanLimits(channelId: string): Promise<boolean> {
  const { rows } = await query<{ slug: string }>(
    `UPDATE channels
        SET mode = 'playlist', playlist_started_at = NOW(), updated_at = NOW()
      WHERE id = $1 AND mode = 'live' AND NOT is_network AND NOT is_main AND plan = 'partner'
      RETURNING slug`,
    [channelId]
  );
  if (!rows[0]) return false;
  await redisClient
    .publish("apex:playout:control", JSON.stringify({ action: "stop", channelId, slug: rows[0].slug }))
    .catch(() => undefined);
  logger.info({ channelId }, "Channel moved to playlist: its plan has no live channel");
  return true;
}

/** Hourly safety net: every channel in line with its plan. */
export async function enforceAllPlanLimits(): Promise<number> {
  const { rows } = await query<{ id: string }>(
    "SELECT id FROM channels WHERE mode = 'live' AND NOT is_network AND NOT is_main AND plan = 'partner'"
  );
  let n = 0;
  for (const r of rows) if (await enforcePlanLimits(r.id)) n++;
  return n;
}

/** Does this channel's schedule get filled with videos between programs? */
export async function fillsGaps(channelId: string): Promise<boolean> {
  const { rows } = await query<{ plan: ChannelPlan; is_network: boolean; is_main: boolean }>(
    "SELECT plan, is_network, is_main FROM channels WHERE id = $1",
    [channelId]
  );
  const c = rows[0];
  // Unknown channel: keep the old behaviour (never dark) rather than guess.
  if (!c) return true;
  return c.is_main || planAllows(c.plan, c.is_network, "fill_gaps");
}
