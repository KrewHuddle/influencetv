import type { PoolClient } from "pg";
import { query, transaction } from "../config/database";
import { TRANSIT } from "../config/pricing";
import { AppError, badRequest, notFound } from "../middleware/errorHandler";

// Transit TV: which episodes are locked for whom, coin wallets, unlocks and
// the Transit Pass. A show is priced when it has a Transit category and a
// number of free episodes; every other video is free to everyone.

/** Where a video sits in its show, and what it costs past the free ones. */
export interface EpisodeGate {
  videoId: string;
  showId: string;
  position: number; // 1-based, across seasons, in the show's order
  freeEpisodes: number;
  coinPrice: number;
}

/** Statuses of a pass that still unlocks everything until its period ends. */
const PASS_LIVE = "status NOT IN ('revoked', 'refunded') AND current_period_end > NOW()";

/** The show order used everywhere: season, then episode number, then age. */
export const EPISODE_ORDER = "se.number NULLS FIRST, v.episode_number NULLS LAST, v.published_at NULLS LAST, v.created_at";

/** The episodes among `videoIds` that sit past their show's free episodes. */
export async function pricedEpisodes(videoIds: string[]): Promise<Map<string, EpisodeGate>> {
  const out = new Map<string, EpisodeGate>();
  if (!videoIds.length) return out;
  const { rows } = await query<{ id: string; show_id: string; pos: number; free_episodes: number; coin_price: number }>(
    `WITH ordered AS (
       SELECT v.id, v.show_id,
              row_number() OVER (PARTITION BY v.show_id ORDER BY ${EPISODE_ORDER})::int AS pos
         FROM videos v LEFT JOIN show_seasons se ON se.id = v.season_id
        WHERE v.status = 'ready'
          AND v.show_id IN (SELECT show_id FROM videos WHERE id = ANY($1::uuid[]) AND show_id IS NOT NULL)
     )
     SELECT o.id, o.show_id, o.pos, s.free_episodes, s.coin_price
       FROM ordered o JOIN shows s ON s.id = o.show_id
      WHERE o.id = ANY($1::uuid[])
        AND s.transit_category IS NOT NULL AND s.free_episodes IS NOT NULL
        AND o.pos > s.free_episodes`,
    [videoIds]
  );
  for (const r of rows) {
    out.set(r.id, { videoId: r.id, showId: r.show_id, position: r.pos, freeEpisodes: r.free_episodes, coinPrice: r.coin_price });
  }
  return out;
}

export async function activePass(userId: string) {
  const { rows } = await query<{ plan: string; source: string; current_period_end: Date; cancel_at_period_end: boolean }>(
    `SELECT plan, source, current_period_end, cancel_at_period_end FROM transit_passes
      WHERE user_id = $1 AND ${PASS_LIVE} ORDER BY current_period_end DESC LIMIT 1`,
    [userId]
  );
  return rows[0] ?? null;
}

/** The episodes among `videoIds` that `userId` (or a signed-out viewer) can't play yet. */
export async function lockedFor(userId: string | null, videoIds: string[]): Promise<Map<string, EpisodeGate>> {
  const priced = await pricedEpisodes(videoIds);
  if (!priced.size || !userId) return priced;
  if (await activePass(userId)) return new Map();
  const { rows } = await query<{ video_id: string }>(
    "SELECT video_id FROM episode_unlocks WHERE user_id = $1 AND video_id = ANY($2::uuid[])",
    [userId, [...priced.keys()]]
  );
  for (const r of rows) priced.delete(r.video_id);
  return priced;
}

/**
 * Take the stream off rows a viewer can't play yet, and say what they cost.
 * Rows keep their title and artwork so the app can show the locked episode.
 */
export async function hideLocked<T extends { id: string; hls_url?: string | null; youtube_video_id?: string | null }>(
  userId: string | null,
  rows: T[]
): Promise<Array<T & { locked: boolean; coin_price: number | null }>> {
  const locked = await lockedFor(userId, rows.map((r) => r.id));
  return rows.map((r) => {
    const gate = locked.get(r.id);
    if (!gate) return { ...r, locked: false, coin_price: null };
    return { ...r, hls_url: null, youtube_video_id: null, locked: true, coin_price: gate.coinPrice };
  });
}

// ── wallet ──────────────────────────────────────────────────────────────────

async function lockWallet(c: PoolClient, userId: string): Promise<{ balance: number; last_bonus_on: string | null }> {
  await c.query("INSERT INTO coin_wallets (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING", [userId]);
  const { rows } = await c.query<{ balance: number; last_bonus_on: string | null }>(
    "SELECT balance, to_char(last_bonus_on, 'YYYY-MM-DD') AS last_bonus_on FROM coin_wallets WHERE user_id = $1 FOR UPDATE",
    [userId]
  );
  return rows[0];
}

export interface CreditInput {
  userId: string;
  delta: number;
  reason: "purchase" | "daily_bonus" | "grant" | "refund";
  source?: "stripe" | "apple" | "google" | "admin" | null;
  amountCents?: number | null;
  /** Unique per purchase: a second credit with the same ref is ignored. */
  ref?: string | null;
  note?: string | null;
  createdBy?: string | null;
}

/** Add (or, for a refund, take back) coins. Returns false when `ref` was already credited. */
export async function creditCoins(input: CreditInput): Promise<boolean> {
  return transaction(async (c) => {
    const w = await lockWallet(c, input.userId);
    const ins = await c.query(
      `INSERT INTO coin_ledger (user_id, delta, reason, source, amount_cents, ref, note, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (ref) DO NOTHING`,
      [input.userId, input.delta, input.reason, input.source ?? null, input.amountCents ?? null,
       input.ref ?? null, input.note ?? null, input.createdBy ?? null]
    );
    if (!ins.rowCount) return false;
    // A refund never takes the balance below zero (coins may be spent already).
    const next = Math.max(0, w.balance + input.delta);
    await c.query("UPDATE coin_wallets SET balance = $2, updated_at = NOW() WHERE user_id = $1", [input.userId, next]);
    return true;
  });
}

/** Today's coins for opening the app. Returns the coins given (0 if already claimed). */
export async function claimDailyBonus(userId: string): Promise<number> {
  return transaction(async (c) => {
    const w = await lockWallet(c, userId);
    const today = (await c.query<{ d: string }>("SELECT to_char(CURRENT_DATE, 'YYYY-MM-DD') AS d")).rows[0].d;
    if (w.last_bonus_on === today) return 0;
    const coins = TRANSIT.dailyBonusCoins;
    await c.query(
      `INSERT INTO coin_ledger (user_id, delta, reason, ref) VALUES ($1, $2, 'daily_bonus', $3)
       ON CONFLICT (ref) DO NOTHING`,
      [userId, coins, `bonus:${userId}:${today}`]
    );
    await c.query(
      "UPDATE coin_wallets SET balance = balance + $2, last_bonus_on = CURRENT_DATE, updated_at = NOW() WHERE user_id = $1",
      [userId, coins]
    );
    return coins;
  });
}

export async function adUnlocksToday(userId: string): Promise<number> {
  const { rows } = await query<{ n: number }>(
    `SELECT COUNT(*)::int AS n FROM episode_unlocks
      WHERE user_id = $1 AND method = 'ad' AND created_at >= date_trunc('day', NOW())`,
    [userId]
  );
  return rows[0].n;
}

export async function walletSummary(userId: string) {
  const [w, pass, used] = await Promise.all([
    query<{ balance: number; last_bonus_on: string | null }>(
      "SELECT balance, to_char(last_bonus_on, 'YYYY-MM-DD') AS last_bonus_on FROM coin_wallets WHERE user_id = $1",
      [userId]
    ),
    activePass(userId),
    adUnlocksToday(userId),
  ]);
  const today = new Date().toISOString().slice(0, 10);
  return {
    coins: w.rows[0]?.balance ?? 0,
    bonusAvailable: w.rows[0]?.last_bonus_on !== today,
    pass,
    adUnlocksLeft: Math.max(0, TRANSIT.adUnlocksPerDay - used),
  };
}

// ── unlocking ───────────────────────────────────────────────────────────────

export type UnlockResult = { unlocked: true; method: "coins" | "ad" | "already"; coins: number };

/** Spend coins on an episode. */
export async function unlockWithCoins(userId: string, videoId: string): Promise<UnlockResult> {
  const gate = (await lockedFor(userId, [videoId])).get(videoId);
  if (!gate) return { unlocked: true, method: "already", coins: (await walletSummary(userId)).coins };
  return transaction(async (c) => {
    const w = await lockWallet(c, userId);
    if (w.balance < gate.coinPrice) {
      throw new AppError(400, `This episode is ${gate.coinPrice} coins and you have ${w.balance}`, "NOT_ENOUGH_COINS", {
        price: gate.coinPrice,
        balance: w.balance,
      });
    }
    const ins = await c.query(
      `INSERT INTO episode_unlocks (user_id, video_id, method, coins) VALUES ($1, $2, 'coins', $3)
       ON CONFLICT (user_id, video_id) DO NOTHING`,
      [userId, videoId, gate.coinPrice]
    );
    if (!ins.rowCount) return { unlocked: true, method: "already", coins: w.balance };
    await c.query(
      "INSERT INTO coin_ledger (user_id, delta, reason, video_id) VALUES ($1, $2, 'unlock', $3)",
      [userId, -gate.coinPrice, videoId]
    );
    const left = w.balance - gate.coinPrice;
    await c.query("UPDATE coin_wallets SET balance = $2, updated_at = NOW() WHERE user_id = $1", [userId, left]);
    return { unlocked: true, method: "coins", coins: left };
  });
}

/**
 * Unlock an episode with a rewarded ad the ad network confirmed in the last
 * hour (see services/admobSsv). Capped per day.
 */
export async function unlockWithAd(userId: string, videoId: string): Promise<UnlockResult> {
  const gate = (await lockedFor(userId, [videoId])).get(videoId);
  if (!gate) return { unlocked: true, method: "already", coins: (await walletSummary(userId)).coins };
  if ((await adUnlocksToday(userId)) >= TRANSIT.adUnlocksPerDay) {
    throw badRequest(`You've used today's ${TRANSIT.adUnlocksPerDay} free unlocks. Use coins or come back tomorrow.`, "AD_LIMIT");
  }
  return transaction(async (c) => {
    const reward = await c.query<{ transaction_id: string }>(
      `SELECT transaction_id FROM ad_rewards
        WHERE user_id = $1 AND used_at IS NULL AND created_at > NOW() - interval '1 hour'
          AND (video_id IS NULL OR video_id = $2)
        ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED`,
      [userId, videoId]
    );
    if (!reward.rows[0]) throw badRequest("We didn't get word that the ad finished. Try again in a moment.", "NO_AD_REWARD");
    await c.query("UPDATE ad_rewards SET used_at = NOW() WHERE transaction_id = $1", [reward.rows[0].transaction_id]);
    await c.query(
      `INSERT INTO episode_unlocks (user_id, video_id, method) VALUES ($1, $2, 'ad')
       ON CONFLICT (user_id, video_id) DO NOTHING`,
      [userId, videoId]
    );
    const w = await lockWallet(c, userId);
    return { unlocked: true, method: "ad", coins: w.balance };
  });
}

// ── Transit Pass ────────────────────────────────────────────────────────────

export interface PassInput {
  userId: string;
  plan: "weekly" | "monthly" | "yearly";
  source: "stripe" | "apple" | "google" | "admin";
  externalId: string;
  status: string;
  periodEnd: Date;
  cancelAtPeriodEnd?: boolean;
}

/** Record a pass as the store or Stripe reports it (safe to repeat). */
export async function upsertPass(p: PassInput): Promise<void> {
  await query(
    `INSERT INTO transit_passes (user_id, plan, source, external_id, status, current_period_end, cancel_at_period_end)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (source, external_id) DO UPDATE SET
       user_id = EXCLUDED.user_id, plan = EXCLUDED.plan, status = EXCLUDED.status,
       current_period_end = GREATEST(transit_passes.current_period_end, EXCLUDED.current_period_end),
       cancel_at_period_end = EXCLUDED.cancel_at_period_end, updated_at = NOW()`,
    [p.userId, p.plan, p.source, p.externalId, p.status, p.periodEnd, p.cancelAtPeriodEnd ?? false]
  );
}

/** End a pass now (refund) or mark how it ended. */
export async function endPass(source: PassInput["source"], externalId: string, status: string, now = false): Promise<void> {
  await query(
    `UPDATE transit_passes SET status = $3, updated_at = NOW(),
            current_period_end = CASE WHEN $4 THEN LEAST(current_period_end, NOW()) ELSE current_period_end END
      WHERE source = $1 AND external_id = $2`,
    [source, externalId, status, now]
  );
}

export async function userExists(userId: string): Promise<boolean> {
  const { rowCount } = await query("SELECT 1 FROM users WHERE id = $1", [userId]);
  return !!rowCount;
}

export async function requireVideo(videoId: string): Promise<void> {
  const { rowCount } = await query("SELECT 1 FROM videos WHERE id = $1 AND status = 'ready'", [videoId]);
  if (!rowCount) throw notFound("Episode not found");
}
