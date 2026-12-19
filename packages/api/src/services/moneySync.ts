/**
 * Copies every Stripe charge into money_ledger and sorts it into what it paid
 * for, so the admin dashboard can show money by app (Influence TV / Transit TV)
 * and by source without asking Stripe on every page load.
 *
 * Re-reads the last few days on each run, so refunds made after a charge are
 * picked up. Safe to run as often as you like.
 */
import type Stripe from "stripe";
import { query } from "../config/database";
import { redisClient } from "../config/redis";
import { stripe, stripeEnabled } from "../config/stripe";
import { logger } from "../config/logger";

export const MONEY_CATEGORIES = {
  viewer_subscription: "Viewer subscriptions",
  channel_plan: "Channel plans",
  ads: "Advertising",
  shop: "Shop sales",
  auction: "Live auctions",
  giving: "Giving (donations)",
  patron: "Patron memberships",
  whitelabel: "White-label",
  transit_pass: "Transit Pass",
  transit_coins: "Transit coins",
  watch_party: "Watch parties",
  other: "Other",
} as const;
export type MoneyCategory = keyof typeof MONEY_CATEGORIES;

type Meta = Record<string, string | undefined>;

function sort(md: Meta, text: string): { category: MoneyCategory; channelId: string | null } {
  const kind = md.kind ?? "";
  const ch = md.channelId ?? null;
  if (kind === "transit_pass") return { category: "transit_pass", channelId: null };
  if (kind === "transit_coins") return { category: "transit_coins", channelId: null };
  if (kind === "giving" || md.donationId) return { category: "giving", channelId: ch };
  if (["ad_order", "ad_campaign_payment", "product_promotion_payment", "campaign", "sponsorship"].includes(kind) || md.adInvoice || md.advertiserId || md.campaignId)
    return { category: "ads", channelId: ch };
  if (kind === "channel_plan" || md.lookupKey) return { category: "channel_plan", channelId: ch };
  if (md.haggle_auction_id) return { category: "auction", channelId: null };
  if (md.orderId) return { category: "shop", channelId: null };
  if (md.tierId) return { category: "patron", channelId: null };
  if (md.itvPortal) return { category: "whitelabel", channelId: null };
  if (md.watchPartyId) return { category: "watch_party", channelId: null };
  if (md.plan && md.userId) return { category: "viewer_subscription", channelId: null };
  if (ch) return { category: "channel_plan", channelId: ch };
  if (/transit/i.test(text)) return { category: /coin/i.test(text) ? "transit_coins" : "transit_pass", channelId: null };
  return { category: "other", channelId: null };
}

async function metaFor(c: Stripe.Charge): Promise<{ md: Meta; text: string }> {
  const pi = typeof c.payment_intent === "object" ? c.payment_intent : null;
  const inv = typeof (c as unknown as { invoice?: unknown }).invoice === "object"
    ? ((c as unknown as { invoice: Stripe.Invoice }).invoice)
    : null;
  const sub = inv && typeof inv.subscription === "object" ? (inv.subscription as Stripe.Subscription) : null;
  let md: Meta = { ...(sub?.metadata ?? {}), ...(pi?.metadata ?? {}), ...(c.metadata ?? {}) };
  let text = [c.description, pi?.description, inv?.lines?.data?.[0]?.description].filter(Boolean).join(" ");
  if (!Object.keys(md).length && pi) {
    // A Checkout payment keeps its labels on the session, not the payment.
    try {
      const s = await stripe.checkout.sessions.list({ payment_intent: pi.id, limit: 1, expand: ["data.line_items"] });
      const sess = s.data[0];
      if (sess) {
        md = { ...(sess.metadata ?? {}) };
        text += " " + (sess.line_items?.data?.map((l) => l.description).join(" ") ?? "");
      }
    } catch { /* best effort */ }
  }
  return { md, text };
}

/** Pull charges from Stripe into money_ledger. Returns how many it saved. */
export async function syncMoney(opts: { full?: boolean } = {}): Promise<number> {
  if (!stripeEnabled) return 0;
  const last = await query<{ t: Date | null }>("SELECT MAX(created_at) AS t FROM money_ledger");
  const since = opts.full || !last.rows[0]?.t
    ? Math.floor(Date.now() / 1000) - 400 * 86400
    : Math.floor(last.rows[0].t.getTime() / 1000) - 3 * 86400;
  let saved = 0;
  for await (const c of stripe.charges.list({
    created: { gte: since },
    limit: 100,
    expand: ["data.balance_transaction", "data.payment_intent", "data.invoice.subscription"],
  })) {
    if (c.status !== "succeeded") continue;
    const { md, text } = await metaFor(c);
    const { category, channelId } = sort(md, text);
    const bt = typeof c.balance_transaction === "object" ? c.balance_transaction : null;
    const app = category.startsWith("transit") ? "transit" : "influence";
    // With a destination charge the network keeps only its application fee.
    // Held marketplace payments (the network pays the seller later) say what the network keeps.
    const network = md.networkFeeCents
      ? Math.min(c.amount, Number(md.networkFeeCents) || 0)
      : c.transfer_data?.destination
        ? c.application_fee_amount ?? 0
        : c.amount;
    await query(
      `INSERT INTO money_ledger (charge_id, created_at, app, category, amount_cents, fee_cents, network_cents,
                                 refunded_cents, channel_id, description, synced_at)
       VALUES ($1, to_timestamp($2), $3, $4, $5, $6, $7, $8, $9, $10, NOW())
       ON CONFLICT (charge_id) DO UPDATE SET
         category = EXCLUDED.category, app = EXCLUDED.app, fee_cents = EXCLUDED.fee_cents,
         network_cents = EXCLUDED.network_cents, refunded_cents = EXCLUDED.refunded_cents,
         channel_id = COALESCE(EXCLUDED.channel_id, money_ledger.channel_id), synced_at = NOW()`,
      [
        c.id, c.created, app, category, c.amount, bt?.fee ?? 0, network, c.amount_refunded,
        channelId && /^[0-9a-f-]{36}$/i.test(channelId) ? channelId : null, text.slice(0, 300) || null,
      ]
    );
    saved++;
  }
  return saved;
}

/** Run a sync at most every few minutes, from whichever server gets there first. */
export async function syncMoneyIfDue(): Promise<void> {
  const got = await redisClient.set("money-sync:lock", "1", "EX", 600, "NX");
  if (!got) return;
  try {
    const n = await syncMoney();
    logger.info({ n }, "money ledger synced");
  } catch (err) {
    logger.warn({ err }, "money sync failed");
  }
}
