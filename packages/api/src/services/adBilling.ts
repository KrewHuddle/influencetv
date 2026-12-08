import { query } from "../config/database";
import { stripe } from "../config/stripe";
import { env } from "../config/env";
import { badRequest } from "../middleware/errorHandler";

import { apportion, FREE_SHARE, sharePercent, splitShares } from "./adShares";

export { sharePercent, type ChannelShare } from "./adShares";

const channelPlans = async (ids: string[]) => {
  if (!ids.length) return new Map<string, number>();
  const { rows } = await query<{ id: string; is_paying: boolean; ad_share_percent: number | null }>(
    "SELECT id, is_paying, ad_share_percent FROM channels WHERE id = ANY($1)",
    [ids]
  );
  return new Map(rows.map((r) => [r.id, sharePercent(r)]));
};

/** Shares for a flat sponsorship: all of it earned on its channel (network-wide: none). */
export async function sponsorshipShares(channelId: string | null, amountCents: number) {
  if (!channelId) return [];
  const plan = await channelPlans([channelId]);
  return splitShares([{ channelId, cents: amountCents, percent: plan.get(channelId) ?? FREE_SHARE }]);
}

/**
 * Shares for a pay-per-view invoice: split by the channel each view was
 * served on since the campaign was last invoiced (live channels directly,
 * on-demand plays through the video's channel).
 */
export async function campaignShares(campaignId: string, since: Date | null, amountCents: number) {
  const { rows } = await query<{ channel_id: string; revenue: string }>(
    `SELECT COALESCE(CASE WHEN i.context = 'linear' THEN i.ref_id END, v.channel_id) AS channel_id,
            SUM(i.revenue_cents) AS revenue
       FROM ad_impressions i
       LEFT JOIN videos v ON i.context = 'vod' AND v.id = i.ref_id
      WHERE i.campaign_id = $1 AND ($2::timestamptz IS NULL OR i.created_at > $2)
      GROUP BY 1`,
    [campaignId, since]
  );
  const raw = rows.filter((r) => r.channel_id).map((r) => ({ channelId: r.channel_id, revenue: Number(r.revenue) }));
  const allRevenue = rows.reduce((n, r) => n + Number(r.revenue), 0);
  // Views with no channel (rare) keep their part with the network.
  const onChannels = allRevenue > 0 ? Math.floor((amountCents * raw.reduce((n, r) => n + r.revenue, 0)) / allRevenue) : 0;
  const parts = apportion(onChannels, raw);
  const plan = await channelPlans(parts.map((p) => p.channelId));
  return splitShares(parts.map((p) => ({ ...p, percent: plan.get(p.channelId) ?? FREE_SHARE })));
}

export const stripeReady = () => Boolean(env.STRIPE_SECRET_KEY);

/**
 * Email the advertiser a Stripe invoice with a pay link (card or bank), due
 * in 14 days. Returns what to store on our side.
 */
export async function sendStripeInvoice(opts: {
  advertiser: { id: string; name: string; email: string; stripe_customer_id: string | null };
  description: string;
  amountCents: number;
  metadata: Record<string, string>;
}): Promise<{ stripeInvoiceId: string; hostedUrl: string | null; dueDate: Date | null }> {
  if (!stripeReady()) {
    throw badRequest("Stripe isn’t connected yet, so invoices can’t be sent", "STRIPE_NOT_CONNECTED");
  }
  let customerId = opts.advertiser.stripe_customer_id;
  if (!customerId) {
    const customer = await stripe.customers.create({
      name: opts.advertiser.name,
      email: opts.advertiser.email,
      metadata: { advertiserId: opts.advertiser.id },
    });
    customerId = customer.id;
    await query("UPDATE advertisers SET stripe_customer_id = $1 WHERE id = $2", [customerId, opts.advertiser.id]);
  }
  const invoice = await stripe.invoices.create({
    customer: customerId,
    collection_method: "send_invoice",
    days_until_due: 14,
    description: opts.description,
    metadata: { ...opts.metadata, adInvoice: "1" },
  });
  await stripe.invoiceItems.create({
    customer: customerId,
    invoice: invoice.id,
    amount: opts.amountCents,
    currency: "usd",
    description: opts.description,
  });
  const sent = await stripe.invoices.sendInvoice(invoice.id);
  return {
    stripeInvoiceId: sent.id,
    hostedUrl: sent.hosted_invoice_url ?? null,
    dueDate: sent.due_date ? new Date(sent.due_date * 1000) : null,
  };
}

/** Stripe told us an invoice was paid (or voided): reflect it on ours. */
export async function markAdInvoice(stripeInvoiceId: string, status: "paid" | "void"): Promise<boolean> {
  const r = await query(
    `UPDATE ad_invoices
        SET status = $2::varchar, paid_at = CASE WHEN $3 THEN NOW() ELSE paid_at END
      WHERE stripe_invoice_id = $1 AND status = 'sent'`,
    [stripeInvoiceId, status, status === "paid"]
  );
  return Boolean(r.rowCount);
}
