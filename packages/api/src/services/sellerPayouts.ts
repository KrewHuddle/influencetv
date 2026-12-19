import { query } from "../config/database";
import { stripe, stripeEnabled } from "../config/stripe";
import { logger } from "../config/logger";
import { AppError } from "../middleware/errorHandler";

/**
 * Seller payouts held until delivery (like Whatnot). The buyer pays the
 * network; the seller's share moves to their Stripe account when:
 *   - tracking shows the package delivered, or
 *   - the buyer confirms it arrived, or
 *   - 7 days have passed since it shipped, or
 *   - it's a digital item (nothing to ship).
 * A refund before release simply refunds the buyer; nothing to claw back.
 */
export const RELEASE_DAYS_AFTER_SHIP = 7;

interface HeldOrder {
  id: string;
  seller_id: string;
  status: string;
  subtotal_cents: number;
  refunded_cents: number;
  platform_fee_cents: number;
  shipping_cents: number;
  label_cost_cents: number;
  stripe_payment_intent_id: string | null;
  payout_status: string | null;
  stripe_account_id: string | null;
}

/** What the seller gets: items after refunds, less the network fee on them, plus shipping, less any label we bought. */
export function sellerShare(o: Pick<HeldOrder, "subtotal_cents" | "refunded_cents" | "platform_fee_cents" | "shipping_cents" | "label_cost_cents">): number {
  const sub = o.subtotal_cents ?? 0;
  const kept = Math.max(0, sub - (o.refunded_cents ?? 0));
  const fee = sub > 0 ? Math.round((o.platform_fee_cents ?? 0) * (kept / sub)) : 0;
  return Math.max(0, kept - fee + (o.shipping_cents ?? 0) - (o.label_cost_cents ?? 0));
}

/** Send a held order's money to its seller. Safe to call more than once. */
export async function releasePayout(orderId: string, reason: string): Promise<boolean> {
  const { rows } = await query<HeldOrder>(
    `SELECT o.id, o.seller_id, o.status, o.subtotal_cents, o.refunded_cents, o.platform_fee_cents, o.shipping_cents,
            o.label_cost_cents, o.stripe_payment_intent_id, o.payout_status, u.stripe_account_id
       FROM orders o JOIN users u ON u.id = o.seller_id
      WHERE o.id = $1`,
    [orderId]
  );
  const o = rows[0];
  if (!o || o.payout_status !== "held") return false;
  if (o.status === "refunded" || o.status === "cancelled") {
    await query("UPDATE orders SET payout_status='none' WHERE id=$1 AND payout_status='held'", [o.id]);
    return false;
  }
  if (!stripeEnabled || !o.stripe_account_id || !o.stripe_payment_intent_id) return false;
  // Held until Stripe can pay the seller; the sweep tries again later.
  if (!(await sellerPayoutsReady(o.seller_id))) return false;

  const amount = sellerShare(o);
  // Claim it first so two sweeps can't both pay.
  const claim = await query("UPDATE orders SET payout_status='releasing' WHERE id=$1 AND payout_status='held' RETURNING id", [o.id]);
  if (!claim.rows.length) return false;
  try {
    let transferId: string | null = null;
    if (amount > 0) {
      const pi = await stripe.paymentIntents.retrieve(o.stripe_payment_intent_id);
      const charge = typeof pi.latest_charge === "string" ? pi.latest_charge : pi.latest_charge?.id;
      const t = await stripe.transfers.create(
        {
          amount,
          currency: "usd",
          destination: o.stripe_account_id,
          transfer_group: `order-${o.id}`,
          // Ties the transfer to the buyer's payment, so it waits for those funds.
          ...(charge ? { source_transaction: charge } : {}),
          metadata: { orderId: o.id, reason },
        },
        { idempotencyKey: `payout-${o.id}` }
      );
      transferId = t.id;
    }
    await query(
      `UPDATE orders SET payout_status='released', payout_transfer_id=$2, payout_cents=$3, payout_released_at=NOW() WHERE id=$1`,
      [o.id, transferId, amount]
    );
    logger.info({ orderId: o.id, amount, reason }, "seller payout released");
    return true;
  } catch (err) {
    await query("UPDATE orders SET payout_status='held' WHERE id=$1 AND payout_status='releasing'", [o.id]);
    logger.warn({ err, orderId: o.id }, "seller payout failed; will retry");
    return false;
  }
}

/** Release everything that's due. Run every few minutes. */
export async function releaseDuePayouts(): Promise<number> {
  const { rows } = await query<{ id: string; why: string }>(
    `SELECT id,
            CASE WHEN tracking_status = 'DELIVERED' THEN 'tracking_delivered'
                 WHEN shipped_at IS NOT NULL THEN 'shipped_7_days'
                 ELSE 'digital' END AS why
       FROM orders
      WHERE payout_status = 'held'
        -- A seller marking it delivered themselves doesn't count: tracking,
        -- the buyer (POST /received pays at once) or 7 days after shipping do.
        AND ((tracking_status = 'DELIVERED' AND status IN ('shipped','delivered'))
             OR (status IN ('shipped','delivered') AND shipped_at < NOW() - ($1 || ' days')::interval)
             OR (status = 'paid' AND download_url IS NOT NULL))
      ORDER BY created_at LIMIT 50`,
    [String(RELEASE_DAYS_AFTER_SHIP)]
  );
  let n = 0;
  for (const r of rows) if (await releasePayout(r.id, r.why)) n++;
  // Refunded or cancelled while held: nothing to pay.
  await query("UPDATE orders SET payout_status='none' WHERE payout_status='held' AND status IN ('refunded','cancelled')");
  return n;
}

/**
 * Refund a buyer. Held: a plain refund (the network still has the money).
 * Released: refund and take the seller's part back from their transfer.
 * Older orders paid straight to the seller: reverse the transfer and fee as before.
 */
export async function refundOrderPayment(o: {
  id: string;
  stripe_payment_intent_id: string;
  payout_status: string | null;
  payout_transfer_id: string | null;
  subtotal_cents: number;
  platform_fee_cents: number;
  refunded_cents: number;
}, amount: number): Promise<void> {
  const idem = `refund-${o.id}-${o.refunded_cents}-${amount}`;
  if (o.payout_status === null) {
    await stripe.refunds.create(
      { payment_intent: o.stripe_payment_intent_id, amount, reverse_transfer: true, refund_application_fee: true, metadata: { orderId: o.id } },
      { idempotencyKey: idem }
    );
    return;
  }
  await stripe.refunds.create({ payment_intent: o.stripe_payment_intent_id, amount, metadata: { orderId: o.id } }, { idempotencyKey: idem });
  if (o.payout_status === "released" && o.payout_transfer_id) {
    // The seller's part of this refund: the amount less the network's fee on it.
    const feeRate = o.subtotal_cents > 0 ? o.platform_fee_cents / o.subtotal_cents : 0;
    const back = Math.round(amount * (1 - feeRate));
    if (back > 0) {
      await stripe.transfers
        .createReversal(o.payout_transfer_id, { amount: back, metadata: { orderId: o.id } }, { idempotencyKey: `${idem}-reversal` })
        .catch((err) => logger.warn({ err, orderId: o.id }, "transfer reversal failed: collect from seller manually"));
    }
  }
}

/** Check tracking on labelled boxes (every 6 hours each); delivered → pay the seller. */
export async function pollLabelTracking(): Promise<void> {
  const { trackingStatus, shippoEnabled } = await import("./shippo");
  if (!shippoEnabled) return;
  const { rows } = await query<{ tracking_number: string; carrier: string }>(
    `SELECT DISTINCT tracking_number, shipping_carrier AS carrier FROM orders
      WHERE status = 'shipped' AND shippo_transaction_id IS NOT NULL AND tracking_number IS NOT NULL
        AND shipped_at > NOW() - interval '30 days'
        AND (tracking_checked_at IS NULL OR tracking_checked_at < NOW() - interval '6 hours')
      LIMIT 25`
  );
  for (const r of rows) {
    const status = await trackingStatus(r.carrier, r.tracking_number).catch(() => null);
    await query(
      `UPDATE orders SET tracking_checked_at = NOW(), tracking_status = COALESCE($2, tracking_status)
              ${status === "DELIVERED" ? ", status='delivered', delivered_at=NOW()" : ""}
        WHERE tracking_number = $1 AND status = 'shipped'`,
      [r.tracking_number, status]
    );
  }
}

/** Every few minutes: pay sellers what's due, and check label tracking. */
export async function sellerPayoutSweep(): Promise<void> {
  const { redisClient } = await import("../config/redis");
  const got = await redisClient.set("seller-payouts:lock", "1", "EX", 240, "NX");
  if (!got) return;
  await pollLabelTracking().catch((err) => logger.warn({ err }, "tracking poll failed"));
  await releaseDuePayouts();
}

/**
 * Can Stripe pay this seller? Their Stripe account has its details in and
 * transfers switched on. Cached on the user; a "not ready" answer is
 * re-checked with Stripe at most once a minute, a "ready" one every 6 hours.
 */
export async function sellerPayoutsReady(userId: string, opts: { fresh?: boolean } = {}): Promise<boolean> {
  const { rows } = await query<{ acct: string | null; ready: boolean; checked: Date | null }>(
    "SELECT stripe_account_id AS acct, seller_payouts_ready AS ready, seller_payouts_checked_at AS checked FROM users WHERE id = $1",
    [userId]
  );
  const u = rows[0];
  if (!u) return false;
  const age = u.checked ? Date.now() - +new Date(u.checked) : Infinity;
  if (u.ready && !opts.fresh && age < 6 * 3600_000) return true;
  if (!u.acct || !stripeEnabled) return u.ready;
  if (!u.ready && !opts.fresh && age < 60_000) return false;
  try {
    const a = await stripe.accounts.retrieve(u.acct);
    const ready = Boolean(a.details_submitted) && a.capabilities?.transfers === "active";
    await query("UPDATE users SET seller_payouts_ready = $2, seller_payouts_checked_at = NOW() WHERE id = $1", [userId, ready]);
    return ready;
  } catch (err) {
    logger.warn({ err, userId }, "couldn't check seller payouts");
    return u.ready;
  }
}

/**
 * A sale's money: the network keeps it all only when the network itself is the
 * seller (staff selling the network's own products). Everyone else's share is
 * held and paid once Stripe can pay them.
 */
export async function networkKeepsAll(sellerId: string | null): Promise<boolean> {
  if (!sellerId) return true;
  const { rows } = await query<{ role: string; acct: string | null }>(
    "SELECT role, stripe_account_id AS acct FROM users WHERE id = $1",
    [sellerId]
  );
  return !rows[0] || (!rows[0].acct && rows[0].role === "super_admin");
}

export const PAYOUTS_NEEDED_MESSAGE = "Finish setting up payouts first (Sell → Set up payouts) so you can get paid.";
export const payoutsNeeded = () => new AppError(403, PAYOUTS_NEEDED_MESSAGE, "PAYOUTS_NEEDED");
