import { randomUUID } from "crypto";
import { query } from "../config/database";
import { redisClient } from "../config/redis";

/**
 * Combined shipping for live shows. A buyer's wins and live purchases from one
 * seller in one show ship in one box, so shipping is paid once (at the highest
 * item's rate). The seller picks per show: bundle (default), a cap, or free.
 */
export type ShowShippingMode = "bundle" | "capped" | "free";
export const SHOW_SHIPPING_MODES: ShowShippingMode[] = ["bundle", "capped", "free"];

/** Purchases from one seller to one buyer this close together count as one show. */
const SHOW_WINDOW_HOURS = 12;

export interface ShowShippingRule {
  mode: ShowShippingMode;
  capCents: number | null;
  liveShopId: string | null;
}

/** The live shop running on a channel right now (if any). */
async function liveShopOn(channelId: string | null, sellerId: string): Promise<string | null> {
  const { rows } = await query<{ id: string }>(
    `SELECT id FROM live_shops
      WHERE status = 'live' AND (($1::uuid IS NOT NULL AND channel_id = $1) OR host_id = $2)
      ORDER BY starts_at DESC NULLS LAST LIMIT 1`,
    [channelId, sellerId]
  );
  return rows[0]?.id ?? null;
}

/** Is a seller selling live on this channel right now (pin, auction or live shop)? */
export async function isLiveSelling(channelId: string | null | undefined, sellerId: string): Promise<boolean> {
  if (channelId) {
    const [pin, auction] = await Promise.all([
      redisClient.get(`pinnedproduct:${channelId}`),
      redisClient.get(`haggle:active:${channelId}`),
    ]);
    if (pin || auction) return true;
  }
  return Boolean(await liveShopOn(channelId ?? null, sellerId));
}

export async function showShippingRule(sellerId: string, channelId: string | null, liveShopId?: string | null): Promise<ShowShippingRule> {
  const ls = liveShopId ?? (await liveShopOn(channelId, sellerId));
  const { rows } = await query<{ mode: string | null; cap: number | null; smode: string; scap: number | null }>(
    `SELECT l.shipping_mode AS mode, l.shipping_cap_cents AS cap,
            u.show_shipping_mode AS smode, u.show_shipping_cap_cents AS scap
       FROM users u LEFT JOIN live_shops l ON l.id = $2
      WHERE u.id = $1`,
    [sellerId, ls]
  );
  const r = rows[0];
  const raw = (r?.mode ?? r?.smode ?? "bundle") as ShowShippingMode;
  const mode = SHOW_SHIPPING_MODES.includes(raw) ? raw : "bundle";
  return { mode, capCents: r?.mode ? r.cap ?? null : r?.scap ?? null, liveShopId: ls };
}

export interface ShowShippingQuote {
  /** What to charge for shipping on this purchase. */
  shipCents: number;
  /** The shipment this purchase goes in. */
  group: string;
  /** Shipping already paid for this shipment before this purchase. */
  alreadyCents: number;
}

/**
 * How much shipping to charge for one more item (or cart) bought in a show,
 * and which box it goes in. `itemShipCents` is the highest shipping among
 * the items being bought now.
 */
export async function quoteShowShipping(args: {
  sellerId: string;
  buyerId: string;
  channelId: string | null;
  liveShopId?: string | null;
  itemShipCents: number;
}): Promise<ShowShippingQuote> {
  const rule = await showShippingRule(args.sellerId, args.channelId, args.liveShopId);

  // Find the open box: unshipped paid orders from this seller to this buyer,
  // in this live shop, or else in the last 12 hours of live selling.
  const { rows } = await query<{ g: string; paid: string }>(
    `SELECT shipment_group AS g, COALESCE(SUM(shipping_cents),0)::text AS paid
       FROM orders
      WHERE seller_id = $1 AND buyer_id = $2 AND shipment_group IS NOT NULL
        AND status = 'paid' AND tracking_number IS NULL
        AND ($3::text IS NULL OR shipment_group LIKE $3 || '%')
        AND created_at > NOW() - ($4 || ' hours')::interval
      GROUP BY shipment_group
      ORDER BY MAX(created_at) DESC LIMIT 1`,
    [args.sellerId, args.buyerId, rule.liveShopId ? `show:${rule.liveShopId}` : null, String(SHOW_WINDOW_HOURS)]
  );
  const open = rows[0];
  const group = open?.g ?? (rule.liveShopId ? `show:${rule.liveShopId}:${randomUUID().slice(0, 8)}` : `live:${randomUUID()}`);
  const already = Number(open?.paid ?? 0);
  const item = Math.max(0, Math.round(args.itemShipCents));

  let ship: number;
  if (rule.mode === "free") ship = 0;
  else {
    // Pay shipping once per box: only the amount above what's already paid.
    ship = Math.max(0, item - already);
    if (rule.mode === "capped" && rule.capCents != null) ship = Math.min(ship, Math.max(0, rule.capCents - already));
  }
  return { shipCents: ship, group, alreadyCents: already };
}

const usd = (c: number) => `$${(c / 100).toFixed(2)}`;

/** One line for the bid panel: what the winner pays for shipping. */
export async function shippingNote(productId: string, sellerId: string, channelId: string | null, liveShopId?: string | null): Promise<string | null> {
  const { rows } = await query<{ ship: number | null; digital: boolean }>(
    "SELECT shipping_cents AS ship, is_digital AS digital FROM products WHERE id=$1",
    [productId]
  );
  const p = rows[0];
  if (!p || p.digital) return null;
  const rule = await showShippingRule(sellerId, channelId, liveShopId);
  if (rule.mode === "free") return "Free shipping";
  const item = p.ship ?? 0;
  if (!item) return "Free shipping";
  const each = rule.mode === "capped" && rule.capCents != null ? Math.min(item, rule.capCents) : item;
  const cap = rule.mode === "capped" && rule.capCents != null ? ` · never more than ${usd(rule.capCents)} this show` : "";
  return `+ ${usd(each)} shipping · win more, pay shipping once${cap}`;
}
