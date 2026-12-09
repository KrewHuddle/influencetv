import { query, transaction } from "../config/database";
import { stripe, stripeEnabled } from "../config/stripe";
import { logger } from "../config/logger";

/** Smallest payout we send, and how long a payment settles before it's paid out. */
export const PAYOUT_MIN_CENTS = 2500;
export const PAYOUT_HOLD_DAYS = 7;

// Each channel's share of every paid ad invoice that hasn't been paid out yet.
// An invoice marked paid out by hand (shares_paid_out_at) is never paid again.
const OWED_SHARES = `
  SELECT i.id AS invoice_id, (s->>'channelId')::uuid AS channel_id, (s->>'cents')::int AS cents,
         i.paid_at, (i.paid_at < NOW() - make_interval(days => ${PAYOUT_HOLD_DAYS})) AS settled
    FROM ad_invoices i
    CROSS JOIN LATERAL jsonb_array_elements(i.channel_shares) s
   WHERE i.status = 'paid' AND i.shares_paid_out_at IS NULL AND i.paid_at IS NOT NULL
     AND (s->>'cents')::int > 0
     AND NOT EXISTS (
       SELECT 1 FROM channel_payout_items pi
        WHERE pi.invoice_id = i.id AND pi.channel_id = (s->>'channelId')::uuid)`;

export type HoldReason = "no_payout_account" | "payouts_not_ready" | "suspended" | "below_minimum" | null;

export interface ChannelOwed {
  channelId: string;
  name: string;
  owedCents: number;      // everything not yet paid out
  availableCents: number; // settled for at least the hold period
  settlingCents: number;  // paid recently, still in the hold period
  hold: HoldReason;       // why it can't be paid now (null = it can)
}

/** What every channel (or one channel) is owed, and whether it can be paid now. */
export async function owedByChannel(channelId?: string): Promise<ChannelOwed[]> {
  const { rows } = await query<{
    channel_id: string; name: string; available: string; settling: string;
    stripe_account_id: string | null; payouts_enabled: boolean; suspended: boolean;
  }>(
    `SELECT o.channel_id, c.name,
            COALESCE(SUM(o.cents) FILTER (WHERE o.settled), 0) AS available,
            COALESCE(SUM(o.cents) FILTER (WHERE NOT o.settled), 0) AS settling,
            c.stripe_account_id, c.payouts_enabled, (c.suspended_at IS NOT NULL) AS suspended
       FROM (${OWED_SHARES}) o
       JOIN channels c ON c.id = o.channel_id
      WHERE ($1::uuid IS NULL OR o.channel_id = $1)
      GROUP BY o.channel_id, c.name, c.stripe_account_id, c.payouts_enabled, c.suspended_at
      ORDER BY available DESC`,
    [channelId ?? null]
  );
  return rows.map((r) => {
    const available = Number(r.available);
    const settling = Number(r.settling);
    const hold: HoldReason = !r.stripe_account_id
      ? "no_payout_account"
      : !r.payouts_enabled
        ? "payouts_not_ready"
        : r.suspended
          ? "suspended"
          : available < PAYOUT_MIN_CENTS
            ? "below_minimum"
            : null;
    return {
      channelId: r.channel_id,
      name: r.name,
      owedCents: available + settling,
      availableCents: available,
      settlingCents: settling,
      hold,
    };
  });
}

export interface PayoutResult {
  channelId: string;
  status: "paid" | "failed" | "skipped";
  amountCents: number;
  reason?: string;
}

/**
 * Pay one channel everything it's owed that has settled. Safe to run twice:
 * shares are claimed in the database before the transfer, and the transfer
 * uses the payout's id so Stripe never sends it twice.
 */
export async function payChannel(channelId: string, opts: { actorId?: string | null; runMonth?: string | null } = {}): Promise<PayoutResult> {
  if (!stripeEnabled) return { channelId, status: "skipped", amountCents: 0, reason: "Stripe isn't set up" };

  const claim = await transaction(async (c) => {
    const ch = await c.query<{ stripe_account_id: string | null; payouts_enabled: boolean; suspended: boolean }>(
      `SELECT stripe_account_id, payouts_enabled, (suspended_at IS NOT NULL) AS suspended
         FROM channels WHERE id = $1 FOR UPDATE`,
      [channelId]
    );
    const info = ch.rows[0];
    if (!info) return { skip: "Channel not found" } as const;
    if (!info.stripe_account_id || !info.payouts_enabled) return { skip: "Payouts aren't connected" } as const;
    if (info.suspended) return { skip: "Channel is suspended" } as const;

    const shares = await c.query<{ invoice_id: string; cents: number }>(
      `SELECT invoice_id, cents FROM (${OWED_SHARES}) o WHERE o.channel_id = $1 AND o.settled`,
      [channelId]
    );
    const total = shares.rows.reduce((n, s) => n + s.cents, 0);
    if (total < PAYOUT_MIN_CENTS) return { skip: "Below the $25 minimum" } as const;

    const p = await c.query<{ id: string }>(
      `INSERT INTO channel_payouts (channel_id, amount_cents, run_month, created_by)
       VALUES ($1,$2,$3,$4) RETURNING id`,
      [channelId, total, opts.runMonth ?? null, opts.actorId ?? null]
    );
    for (const s of shares.rows) {
      await c.query(
        "INSERT INTO channel_payout_items (payout_id, invoice_id, channel_id, cents) VALUES ($1,$2,$3,$4)",
        [p.rows[0].id, s.invoice_id, channelId, s.cents]
      );
    }
    return { payoutId: p.rows[0].id, total, account: info.stripe_account_id } as const;
  });

  if ("skip" in claim) return { channelId, status: "skipped", amountCents: 0, reason: claim.skip };

  // One transfer per invoice share, tied to that invoice's charge when we have
  // it, so the money comes from the advertiser's payment rather than the
  // platform balance. A share whose transfer fails goes back to owed.
  const items = await query<{ invoice_id: string; cents: number; stripe_invoice_id: string | null; stripe_charge_id: string | null }>(
    `SELECT pi.invoice_id, pi.cents, i.stripe_invoice_id, i.stripe_charge_id
       FROM channel_payout_items pi JOIN ad_invoices i ON i.id = pi.invoice_id
      WHERE pi.payout_id = $1`,
    [claim.payoutId]
  );
  let sent = 0;
  const failures: string[] = [];
  for (const it of items.rows) {
    try {
      const charge = await chargeFor(it.invoice_id, it.stripe_invoice_id, it.stripe_charge_id);
      const transfer = await stripe.transfers.create(
        {
          amount: it.cents,
          currency: "usd",
          destination: claim.account,
          description: "Influence TV ad revenue share",
          transfer_group: `payout-${claim.payoutId}`,
          ...(charge ? { source_transaction: charge } : {}),
          metadata: { payoutId: claim.payoutId, channelId, invoiceId: it.invoice_id },
        },
        { idempotencyKey: `channel-payout-${claim.payoutId}-${it.invoice_id}` }
      );
      await query(
        "UPDATE channel_payout_items SET stripe_transfer_id = $3 WHERE payout_id = $1 AND invoice_id = $2",
        [claim.payoutId, it.invoice_id, transfer.id]
      );
      sent += it.cents;
    } catch (err) {
      failures.push(((err as Error).message ?? "Transfer failed").slice(0, 200));
      await query("DELETE FROM channel_payout_items WHERE payout_id = $1 AND invoice_id = $2", [claim.payoutId, it.invoice_id]);
    }
  }

  if (sent === 0) {
    const reason = failures[0] ?? "Transfer failed";
    await query("UPDATE channel_payouts SET status = 'failed', failure_reason = $2 WHERE id = $1", [claim.payoutId, reason]);
    logger.warn({ channelId, reason }, "channel payout failed");
    return { channelId, status: "failed", amountCents: claim.total, reason };
  }

  await query(
    `UPDATE channel_payouts
        SET status = 'paid', amount_cents = $2, paid_at = NOW(),
            failure_reason = $3, stripe_transfer_id = $4
      WHERE id = $1`,
    [claim.payoutId, sent, failures.length ? `Some shares will retry: ${failures[0]}` : null, `group:payout-${claim.payoutId}`]
  );
  // An invoice whose every channel share is now paid counts as paid out.
  await query(
    `UPDATE ad_invoices i SET shares_paid_out_at = NOW()
      WHERE i.id IN (SELECT invoice_id FROM channel_payout_items WHERE payout_id = $1)
        AND i.shares_paid_out_at IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM jsonb_array_elements(i.channel_shares) s
           WHERE (s->>'cents')::int > 0
             AND NOT EXISTS (
               SELECT 1 FROM channel_payout_items pi JOIN channel_payouts p ON p.id = pi.payout_id
                WHERE pi.invoice_id = i.id AND pi.channel_id = (s->>'channelId')::uuid AND p.status = 'paid'))`,
    [claim.payoutId]
  );
  if (failures.length) logger.warn({ channelId, failures }, "some payout shares failed");
  return { channelId, status: "paid", amountCents: sent, ...(failures.length ? { reason: failures[0] } : {}) };
}

/** The charge behind an ad invoice (cached), so a transfer can draw on it. */
async function chargeFor(invoiceId: string, stripeInvoiceId: string | null, cached: string | null): Promise<string | null> {
  if (cached) return cached;
  if (!stripeInvoiceId) return null;
  try {
    const inv = await stripe.invoices.retrieve(stripeInvoiceId);
    const charge = typeof inv.charge === "string" ? inv.charge : inv.charge?.id ?? null;
    if (charge) await query("UPDATE ad_invoices SET stripe_charge_id = $2 WHERE id = $1", [invoiceId, charge]);
    return charge;
  } catch {
    return null;
  }
}

/** Pay every channel that can be paid now. */
export async function payAllChannels(opts: { actorId?: string | null; runMonth?: string | null } = {}): Promise<PayoutResult[]> {
  const owed = await owedByChannel();
  const results: PayoutResult[] = [];
  for (const o of owed.filter((x) => x.hold === null)) {
    results.push(await payChannel(o.channelId, opts));
  }
  return results;
}

/**
 * The monthly run: on the 1st (UTC), once per month. Called hourly by the
 * worker; records the month first so a restart can't pay twice.
 */
export async function runMonthlyPayouts(now = new Date()): Promise<PayoutResult[] | null> {
  if (now.getUTCDate() !== 1) return null;
  const month = now.toISOString().slice(0, 7);
  const claimed = await query(
    `INSERT INTO network_settings (key, value, updated_at) VALUES ('payouts_last_run', $1, NOW())
     ON CONFLICT (key) DO UPDATE SET value = $1, updated_at = NOW()
       WHERE network_settings.value IS DISTINCT FROM $1
     RETURNING key`,
    [month]
  );
  if (!claimed.rowCount) return null; // already ran this month
  return payAllChannels({ runMonth: month });
}

/** A channel's payout history. */
export async function payoutHistory(channelId?: string, limit = 50) {
  const { rows } = await query(
    `SELECT p.id, p.channel_id, c.name AS channel_name, p.amount_cents, p.status, p.failure_reason,
            p.run_month, p.created_at, p.paid_at
       FROM channel_payouts p JOIN channels c ON c.id = p.channel_id
      WHERE ($1::uuid IS NULL OR p.channel_id = $1)
      ORDER BY p.created_at DESC LIMIT $2`,
    [channelId ?? null, limit]
  );
  return rows;
}

/** The next monthly payout date (UTC), as YYYY-MM-DD. */
export const nextPayoutDate = (now = new Date()) =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString().slice(0, 10);
