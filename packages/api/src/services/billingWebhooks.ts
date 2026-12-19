import type Stripe from "stripe";
import { query, transaction } from "../config/database";
import { stripe } from "../config/stripe";
import { CHANNEL_PLANS, type ChannelPlan, type SponsorPackage } from "../config/pricing";
import { sponsorshipShares } from "./adBilling";
import { markChannelPaid } from "./channelStatus";
import { enforcePlanLimits } from "./planLimits";
import { syncBrandedApps, syncEmbed } from "./whitelabel";

// Stripe events for the rate card: channel plans and self-serve ad orders.
// Every handler is safe to run twice (Stripe retries, and events can arrive
// in any order).

const PAYING_STATUSES = new Set(["active", "trialing", "past_due"]);

const planFromSub = (sub: Stripe.Subscription): ChannelPlan => {
  const key = sub.items.data[0]?.price?.lookup_key;
  const byKey = (Object.entries(CHANNEL_PLANS) as [ChannelPlan, (typeof CHANNEL_PLANS)[ChannelPlan]][]).find(
    ([, p]) => p.lookupKey && p.lookupKey === key
  );
  return byKey?.[0] ?? ((sub.metadata.plan as ChannelPlan) || "pro");
};

/** Reflect a channel's Stripe subscription on the channel. */
export async function syncChannelPlan(sub: Stripe.Subscription, deleted = false): Promise<void> {
  const channelId = sub.metadata.channelId;
  if (!channelId) return;
  if (deleted || !PAYING_STATUSES.has(sub.status)) {
    await query(
      `UPDATE channels
          SET plan = COALESCE(comp_plan, 'partner'), is_paying = comp_plan IS NOT NULL,
              plan_status = CASE WHEN comp_plan IS NOT NULL THEN 'comped' ELSE $2 END,
              stripe_subscription_id = CASE WHEN $3 THEN NULL ELSE stripe_subscription_id END
        WHERE id = $1 AND (stripe_subscription_id IS NULL OR stripe_subscription_id = $4)`,
      [channelId, deleted ? "canceled" : sub.status, deleted, sub.id]
    );
    // Back on the free plan: a live channel becomes a playlist channel.
    await enforcePlanLimits(channelId);
    return;
  }
  await query(
    `UPDATE channels
        SET plan = $2, is_paying = true, plan_status = $3, stripe_subscription_id = $4,
            stripe_customer_id = COALESCE(stripe_customer_id, $5)
      WHERE id = $1`,
    [channelId, planFromSub(sub), sub.status, sub.id, sub.customer as string]
  );
}

const sponsorshipTitle = (o: { package: SponsorPackage; show_name: string | null; business_name: string; channel_name: string | null }) =>
  o.package === "show"
    ? `${o.show_name}, presented by ${o.business_name}`
    : o.package === "channel"
      ? `${o.channel_name ?? "Channel"}, sponsored by ${o.business_name}`
      : `Influence TV, presented by ${o.business_name}`;

/**
 * An ad order was paid: record the advertiser and, for a sponsorship, the
 * sponsorship itself (its spot is attached by the network team).
 */
export async function fulfillAdOrder(orderId: string, customerId: string | null, subscriptionId: string | null): Promise<void> {
  await transaction(async (c) => {
    const { rows } = await c.query<{
      id: string; package: SponsorPackage | "views"; channel_id: string | null; show_name: string | null;
      amount_cents: number; business_name: string; contact_name: string | null; email: string; phone: string | null;
      status: string; channel_name: string | null;
    }>(
      `SELECT o.*, ch.name AS channel_name FROM ad_orders o
         LEFT JOIN channels ch ON ch.id = o.channel_id
        WHERE o.id = $1 FOR UPDATE OF o`,
      [orderId]
    );
    const o = rows[0];
    if (!o || o.status !== "pending") return;

    // One network advertiser per email address.
    const found = await c.query<{ id: string }>(
      "SELECT id FROM advertisers WHERE lower(email) = lower($1) AND channel_id IS NULL ORDER BY created_at LIMIT 1",
      [o.email]
    );
    let advertiserId = found.rows[0]?.id;
    if (!advertiserId) {
      const ins = await c.query<{ id: string }>(
        `INSERT INTO advertisers (name, contact_name, email, phone, stripe_customer_id)
         VALUES ($1,$2,$3,$4,$5) RETURNING id`,
        [o.business_name, o.contact_name, o.email, o.phone, customerId]
      );
      advertiserId = ins.rows[0].id;
    } else if (customerId) {
      await c.query(
        "UPDATE advertisers SET stripe_customer_id = COALESCE(stripe_customer_id, $2) WHERE id = $1",
        [advertiserId, customerId]
      );
    }

    let sponsorshipId: string | null = null;
    if (o.package !== "views") {
      const sp = await c.query<{ id: string }>(
        `INSERT INTO sponsorships
           (advertiser_id, channel_id, title, amount_cents, billing, start_date, package, stripe_subscription_id)
         VALUES ($1,$2,$3,$4,'monthly',CURRENT_DATE,$5,$6) RETURNING id`,
        [advertiserId, o.package === "network" ? null : o.channel_id, sponsorshipTitle({ ...o, package: o.package }),
         o.amount_cents, o.package, subscriptionId]
      );
      sponsorshipId = sp.rows[0].id;
    }

    await c.query(
      `UPDATE ad_orders
          SET status = 'paid', paid_at = NOW(), advertiser_id = $2, sponsorship_id = $3,
              stripe_subscription_id = $4
        WHERE id = $1`,
      [orderId, advertiserId, sponsorshipId, subscriptionId]
    );
  });
}

/** checkout.session.completed for a rate-card purchase. Returns true if handled. */
export async function handleBillingCheckout(session: Stripe.Checkout.Session): Promise<boolean> {
  const kind = session.metadata?.kind;
  if (kind === "channel_plan" && session.subscription) {
    const sub = await stripe.subscriptions.retrieve(session.subscription as string);
    await syncChannelPlan(sub);
    if (sub.metadata.channelId) await markChannelPaid(sub.metadata.channelId);
    return true;
  }
  if ((kind === "channel_embed" || kind === "branded_apps") && session.subscription) {
    const sub = await stripe.subscriptions.retrieve(session.subscription as string);
    if (kind === "channel_embed") await syncEmbed(sub);
    else await syncBrandedApps(sub);
    return true;
  }
  if (kind === "ad_campaign_payment" && session.metadata?.paymentId) {
    if (session.payment_status === "unpaid") return true;
    const { completeCampaignPayment } = await import("../routes/advertisers");
    await completeCampaignPayment(
      session.metadata.paymentId,
      (session.payment_intent as string | null) ?? null
    );
    return true;
  }
  if (kind === "product_promotion_payment" && session.metadata?.paymentId) {
    if (session.payment_status === "unpaid") return true;
    const { completePromotionPayment } = await import("../routes/productCards");
    await completePromotionPayment(session.metadata.paymentId, (session.payment_intent as string | null) ?? null);
    return true;
  }
  if (kind === "ad_order" && session.metadata?.orderId) {
    if (session.payment_status === "unpaid") return true; // e.g. a bank payment still clearing
    await fulfillAdOrder(
      session.metadata.orderId,
      (session.customer as string | null) ?? null,
      (session.subscription as string | null) ?? null
    );
    return true;
  }
  return false;
}

/**
 * invoice.paid on a self-serve sponsorship: log it with the other ad
 * invoices so the channel's share is owed and paid out the usual way.
 */
export async function recordSponsorshipInvoice(invoice: Stripe.Invoice, sub: Stripe.Subscription): Promise<void> {
  if (sub.metadata.kind !== "ad_order" || !sub.metadata.orderId) return;
  await fulfillAdOrder(sub.metadata.orderId, sub.customer as string, sub.id);
  const { rows } = await query<{ id: string; advertiser_id: string; channel_id: string | null; title: string }>(
    "SELECT id, advertiser_id, channel_id, title FROM sponsorships WHERE stripe_subscription_id = $1",
    [sub.id]
  );
  const sp = rows[0];
  if (!sp || invoice.amount_paid <= 0) return;
  const shares = await sponsorshipShares(sp.channel_id, invoice.amount_paid);
  await query(
    `INSERT INTO ad_invoices
       (advertiser_id, kind, ref_id, channel_id, description, amount_cents, channel_shares,
        period_start, period_end, status, stripe_invoice_id, hosted_url, paid_at)
     VALUES ($1,'sponsorship',$2,$3,$4,$5,$6,to_timestamp($7)::date,to_timestamp($8)::date,'paid',$9,$10,NOW())
     ON CONFLICT (stripe_invoice_id) DO NOTHING`,
    [sp.advertiser_id, sp.id, sp.channel_id, sp.title, invoice.amount_paid, JSON.stringify(shares),
     invoice.period_start, invoice.period_end, invoice.id, invoice.hosted_invoice_url ?? null]
  );
}

/** A self-serve sponsorship's subscription ended or lapsed. */
export async function syncSponsorship(sub: Stripe.Subscription, deleted: boolean): Promise<void> {
  if (sub.metadata.kind !== "ad_order") return;
  const active = !deleted && PAYING_STATUSES.has(sub.status);
  await query(
    `UPDATE sponsorships
        SET is_active = $2, end_date = CASE WHEN $2 THEN end_date ELSE COALESCE(end_date, CURRENT_DATE) END
      WHERE stripe_subscription_id = $1`,
    [sub.id, active]
  );
}

