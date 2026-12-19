import { query, transaction } from "../config/database";
import { redisClient } from "../config/redis";
import { logger } from "../config/logger";
import { apportion, FREE_SHARE, sharePercent, splitShares } from "./adShares";

/**
 * Product cards: a small "shop this" card that slides up over a show while it
 * keeps playing. A show gets cards from two places:
 *  - product moments set by hand (video_products), and
 *  - automatic cards at natural moments, filled first by paid promotions
 *    (product_promotions) and otherwise by house products, so every show
 *    carries products unless its creator turned automatic cards off.
 */

/** How long a card stays up. */
export const CARD_SECONDS = 20;
/** No automatic card in a show's first two minutes, and never closer than 8 minutes apart. */
const FIRST_AT = 120;
const GAP = 8 * 60;
const MAX_AUTO = 3;

export interface Moment {
  at: number;
  productId: string;
  title: string;
  thumbnailUrl: string | null;
  priceCents: number;
  compareAtCents: number | null;
  kind: "sold" | "affiliate";
  retailer: string | null;
  sponsored: boolean;
  promotionId: string | null;
  source: "manual" | "auto";
}

interface VideoInfo {
  id: string;
  duration: number;
  channel_id: string | null;
  show_id: string | null;
  tags: string[] | null;
  genre: string | null;
  title: string;
  cue: number[] | null;
  off: boolean;
  channel_genre: string | null;
  show_title: string | null;
  show_genre: string | null;
}

async function videoInfo(videoId: string): Promise<VideoInfo | null> {
  const { rows } = await query<VideoInfo>(
    `SELECT v.id, COALESCE(v.duration_seconds, 0) AS duration, v.channel_id, v.show_id, v.tags, v.genre, v.title,
            v.ad_cue_points AS cue, (v.product_cards_off OR COALESCE(s.product_cards_off, FALSE)) AS off,
            c.genre AS channel_genre, s.title AS show_title, s.genre AS show_genre
       FROM videos v
       LEFT JOIN shows s ON s.id = v.show_id
       LEFT JOIN channels c ON c.id = v.channel_id
      WHERE v.id = $1`,
    [videoId]
  );
  return rows[0] ?? null;
}

/**
 * Where automatic cards go: about a minute after each ad cue point when the
 * video has them, else every ~12 minutes; never in the first two minutes,
 * at least 8 minutes apart and away from hand-set moments, at most three.
 */
export function autoSlots(duration: number, cue: number[] | null, taken: number[]): number[] {
  if (duration < FIRST_AT + 60) return [];
  const candidates = cue?.length
    ? cue.map((c) => c + 60)
    : Array.from({ length: Math.floor((duration - FIRST_AT) / (12 * 60)) + 1 }, (_, i) => Math.max(FIRST_AT, 4 * 60) + i * 12 * 60);
  const out: number[] = [];
  for (const at of candidates.sort((a, b) => a - b)) {
    if (at < FIRST_AT || at > duration - CARD_SECONDS - 10) continue;
    if ([...taken, ...out].some((t) => Math.abs(t - at) < GAP)) continue;
    out.push(Math.round(at));
    if (out.length >= MAX_AUTO) break;
  }
  return out;
}

const words = (...parts: (string | string[] | null | undefined)[]) =>
  new Set(
    parts
      .flat()
      .filter(Boolean)
      .join(" ")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length > 2)
  );

interface Candidate {
  product_id: string;
  title: string;
  thumbnail_url: string | null;
  base_price_cents: number;
  compare_at_price_cents: number | null;
  kind: "sold" | "affiliate";
  affiliate_network: string | null;
  category: string | null;
  tags: string[] | null;
  promotion_id: string | null;
  served: number;
}

const productCols = `p.id AS product_id, p.title, p.thumbnail_url, p.base_price_cents, p.compare_at_price_cents,
  COALESCE(p.kind, 'sold') AS kind, p.affiliate_network, p.category, p.tags`;
const buyable = `p.status = 'approved' AND (p.kind = 'affiliate' OR NOT p.track_inventory OR p.inventory_count > 0)`;

/** Paid promotions that may show on this video, least shown first. */
async function paidCandidates(v: { channel_id: string | null; show_id: string | null }): Promise<Candidate[]> {
  const { rows } = await query<Candidate>(
    `SELECT ${productCols}, pp.id AS promotion_id, pp.views AS served
       FROM product_promotions pp JOIN products p ON p.id = pp.product_id
      WHERE pp.status = 'active' AND pp.spent_millicents < pp.paid_cents::bigint * 1000 - pp.refunded_cents::bigint * 1000
        AND ${buyable}
        AND (pp.target = 'network'
             OR (pp.target = 'channel' AND pp.channel_id = $1)
             OR (pp.target = 'show' AND pp.show_id = $2))
      ORDER BY pp.views ASC
      LIMIT 30`,
    [v.channel_id, v.show_id]
  );
  return rows;
}

/** House products: the network's own items (books, affiliate picks), when no one has paid. */
async function houseCandidates(): Promise<Candidate[]> {
  const { rows } = await query<Candidate>(
    `SELECT ${productCols}, NULL::uuid AS promotion_id, 0 AS served
       FROM products p JOIN users u ON u.id = p.seller_id
      WHERE ${buyable} AND u.role = 'super_admin'
      ORDER BY random() LIMIT 40`
  );
  return rows;
}

function score(c: Candidate, topic: Set<string>): number {
  const mine = words(c.title, c.category, c.tags);
  let n = 0;
  for (const w of mine) if (topic.has(w)) n++;
  return n;
}

function toMoment(c: Candidate, at: number, source: "manual" | "auto"): Moment {
  return {
    at,
    productId: c.product_id,
    title: c.title,
    thumbnailUrl: c.thumbnail_url,
    priceCents: c.base_price_cents,
    compareAtCents: c.compare_at_price_cents,
    kind: c.kind,
    retailer: c.affiliate_network,
    sponsored: Boolean(c.promotion_id),
    promotionId: c.promotion_id,
    source,
  };
}

/** Every product moment in a video: the hand-set ones, then automatic ones. */
export async function momentsFor(videoId: string): Promise<Moment[]> {
  const v = await videoInfo(videoId);
  if (!v) return [];
  const manual = await query<Candidate & { at: number }>(
    `SELECT ${productCols}, NULL::uuid AS promotion_id, 0 AS served, vp.timestamp_seconds AS at
       FROM video_products vp JOIN products p ON p.id = vp.product_id
      WHERE vp.video_id = $1 AND p.status = 'approved'
      ORDER BY vp.timestamp_seconds`,
    [videoId]
  );
  const out: Moment[] = manual.rows.map((r) => toMoment(r, Number(r.at), "manual"));
  if (v.off) return out;

  const slots = autoSlots(Number(v.duration), v.cue, out.map((m) => m.at));
  if (!slots.length) return out;
  const topic = words(v.title, v.tags, v.genre, v.channel_genre, v.show_title, v.show_genre);
  const used = new Set(out.map((m) => m.productId));
  const pick = (list: Candidate[]) => {
    const fresh = list.filter((c) => !used.has(c.product_id));
    if (!fresh.length) return null;
    // Best topic match first; ties keep the list's own order (least shown, or random).
    const best = fresh.reduce((a, c) => (score(c, topic) > score(a, topic) ? c : a), fresh[0]);
    used.add(best.product_id);
    return best;
  };
  const [paid, house] = await Promise.all([paidCandidates(v), houseCandidates()]);
  for (const at of slots) {
    const c = pick(paid) ?? pick(house);
    if (c) out.push(toMoment(c, at, "auto"));
  }
  return out.sort((a, b) => a.at - b.at);
}

/**
 * A viewer saw a card. Counted once per viewer, video and product every six
 * hours; a paid card is charged its rate per 1,000 views and credited to the
 * channel whose show carried it.
 */
export async function recordCardView(v: {
  productId: string;
  promotionId: string | null;
  videoId: string | null;
  channelId: string | null;
  context: "vod" | "linear";
  platform: string | null;
  viewer: string;
}): Promise<{ counted: boolean }> {
  const key = `pcv:${v.viewer}:${v.videoId ?? v.channelId}:${v.productId}`;
  const fresh = await redisClient.set(key, "1", "EX", 6 * 3600, "NX").catch(() => "OK");
  if (fresh !== "OK") return { counted: false };

  // The channel credited: a live channel's own airing, or the video's channel.
  let channelId = v.channelId;
  if (!channelId && v.videoId) {
    const r = await query<{ channel_id: string | null }>("SELECT channel_id FROM videos WHERE id = $1", [v.videoId]);
    channelId = r.rows[0]?.channel_id ?? null;
  }
  let cost = 0;
  let promotionId: string | null = null;
  if (v.promotionId) {
    const p = await query<{ cpm_cents: number }>(
      `UPDATE product_promotions
          SET views = views + 1, spent_millicents = LEAST(spent_millicents + cpm_cents, (paid_cents - refunded_cents)::bigint * 1000), updated_at = NOW(),
              status = CASE WHEN spent_millicents + cpm_cents >= (paid_cents - refunded_cents)::bigint * 1000 THEN 'ended' ELSE status END
        WHERE id = $1 AND product_id = $2 AND status = 'active'
        RETURNING cpm_cents`,
      [v.promotionId, v.productId]
    );
    if (p.rows[0]) {
      cost = p.rows[0].cpm_cents;
      promotionId = v.promotionId;
    }
  }
  await query(
    `INSERT INTO product_card_views (promotion_id, product_id, video_id, channel_id, context, platform, cost_millicents)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [promotionId, v.productId, v.videoId, channelId, v.context, v.platform?.slice(0, 20) ?? null, cost]
  );
  return { counted: true };
}

/** A viewer tapped a card (buy, add to cart or open the retailer). */
export async function recordCardClick(productId: string, promotionId: string | null): Promise<void> {
  if (promotionId) {
    await query("UPDATE product_promotions SET clicks = clicks + 1 WHERE id = $1 AND product_id = $2", [promotionId, productId]);
  }
}

/**
 * Turn spent promotion money into channel shares, logged as ad invoices so the
 * usual payout run pays each channel. Runs with the daily sweeps.
 */
export async function settleProductCards(): Promise<void> {
  const { rows } = await query<{ id: string; name: string; spent: string; settled_cents: number; settled_until: Date | null }>(
    `SELECT id, name, spent_millicents AS spent, settled_cents, settled_until
       FROM product_promotions
      WHERE spent_millicents / 1000 - settled_cents >= 100
         OR (status = 'ended' AND spent_millicents / 1000 > settled_cents)`
  );
  for (const p of rows) {
    try {
      const total = Math.floor(Number(p.spent) / 1000);
      const amount = total - p.settled_cents;
      if (amount <= 0) continue;
      const until = new Date();
      const by = await query<{ channel_id: string; revenue: string }>(
        `SELECT channel_id, SUM(cost_millicents) AS revenue FROM product_card_views
          WHERE promotion_id = $1 AND channel_id IS NOT NULL
            AND ($2::timestamptz IS NULL OR created_at > $2) AND created_at <= $3
          GROUP BY channel_id`,
        [p.id, p.settled_until, until]
      );
      const parts = apportion(amount, by.rows.map((r) => ({ channelId: r.channel_id, revenue: Number(r.revenue) })));
      const plans = parts.length
        ? await query<{ id: string; is_paying: boolean; ad_share_percent: number | null }>(
            "SELECT id, is_paying, ad_share_percent FROM channels WHERE id = ANY($1)",
            [parts.map((x) => x.channelId)]
          )
        : { rows: [] };
      const pct = new Map(plans.rows.map((r) => [r.id, sharePercent(r)]));
      const shares = splitShares(parts.map((x) => ({ ...x, percent: pct.get(x.channelId) ?? FREE_SHARE })));
      await transaction(async (c) => {
        await c.query(
          `INSERT INTO ad_invoices (advertiser_id, kind, ref_id, description, amount_cents, channel_shares,
                                    period_start, period_end, status, paid_at)
           VALUES (NULL, 'product_cards', $1, $2, $3, $4, COALESCE($5::date, CURRENT_DATE), $6::date, 'paid', NOW())`,
          [p.id, `Promoted product: ${p.name}`.slice(0, 500), amount, JSON.stringify(shares), p.settled_until, until]
        );
        await c.query("UPDATE product_promotions SET settled_cents = $2, settled_until = $3 WHERE id = $1", [p.id, total, until]);
      });
    } catch (err) {
      logger.warn({ err, promotion: p.id }, "product card settlement failed");
    }
  }
}
