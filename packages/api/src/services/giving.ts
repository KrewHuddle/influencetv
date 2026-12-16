import { query } from "../config/database";
import { sendEmail } from "../config/email";
import { env } from "../config/env";
import { logger } from "../config/logger";

const money = (c: number) => `$${(c / 100).toFixed(2)}`;
const esc = (v: string) =>
  String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** A gift was paid: mark it and email the giver a receipt (once). */
export async function completeDonation(donationId: string, paymentIntentId: string): Promise<void> {
  const { rows } = await query<{
    id: string; amount_cents: number; donor_email: string | null; donor_name: string | null;
    channel_name: string; channel_slug: string; created_at: string;
  }>(
    `UPDATE donations d SET status = 'succeeded', succeeded_at = NOW(), stripe_payment_intent_id = COALESCE(d.stripe_payment_intent_id, $2)
       FROM channels c
      WHERE d.id = $1 AND c.id = d.channel_id AND d.status = 'pending'
      RETURNING d.id, d.amount_cents, d.donor_email, d.donor_name, c.name AS channel_name, c.slug AS channel_slug, d.created_at`,
    [donationId, paymentIntentId]
  );
  const d = rows[0];
  if (!d?.donor_email) return;
  const date = new Date(d.created_at).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
  const html = `<p>${d.donor_name ? `Dear ${esc(d.donor_name)},` : "Hello,"}</p>
<p>Thank you for your gift of <strong>${money(d.amount_cents)}</strong> to <strong>${esc(d.channel_name)}</strong> on ${date}.</p>
<p>Receipt number: ${d.id.slice(0, 8).toUpperCase()}<br/>No goods or services were provided in exchange for this gift.</p>
<p>Influence TV Network processed this gift for ${esc(d.channel_name)}. For a year-end giving statement, please contact the ministry directly.</p>
<p><a href="${env.FRONTEND_URL}/live/${d.channel_slug}">Watch ${esc(d.channel_name)}</a></p>`;
  try {
    await sendEmail(d.donor_email, `Your gift to ${d.channel_name}`, html, html.replace(/<[^>]+>/g, " "));
    await query("UPDATE donations SET receipt_sent_at = NOW() WHERE id = $1", [d.id]);
  } catch (err) {
    logger.warn({ err, donationId }, "Gift receipt email failed");
  }
}

/** A refund in Stripe (dashboard or API) for a gift. Safe to repeat. */
export async function refundDonationByIntent(paymentIntentId: string, refundedCents: number): Promise<void> {
  await query(
    `UPDATE donations SET refunded_cents = LEAST(amount_cents, $2),
            status = CASE WHEN $2 >= amount_cents THEN 'refunded' ELSE status END
      WHERE stripe_payment_intent_id = $1`,
    [paymentIntentId, refundedCents]
  );
}
