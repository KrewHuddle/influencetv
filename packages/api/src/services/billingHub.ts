import type Stripe from "stripe";
import { refundDonationByIntent } from "./giving";
import { query, transaction } from "../config/database";
import { stripe, stripeEnabled } from "../config/stripe";
import { logger } from "../config/logger";
import { CHANNEL_PLANS } from "../config/pricing";
import { badRequest, notFound } from "../middleware/errorHandler";
import { enforcePlanLimits } from "./planLimits";

// The admin billing hub: every paying account in one place (channels,
// advertisers, viewers), what Stripe has billed them, and the money tools —
// refunds, account credit, free comps, cancelling, retrying a failed payment.
// Stripe is the record of invoices and payments; the database says whose
// Stripe customer is whose.

export type AccountType = "channel" | "advertiser" | "viewer";
export const ACCOUNT_TYPES: AccountType[] = ["channel", "advertiser", "viewer"];

export interface Account {
  type: AccountType;
  id: string;
  name: string;
  email: string | null;
  stripeCustomerId: string | null;
  plan: string | null;         // channels: partner | pro | plus
  planStatus: string | null;   // Stripe status, or 'comped'
  compPlan: string | null;
  compUntil: string | null;
  compNote: string | null;
  paymentFailedAt: string | null;
  suspendedAt: string | null;
  monthlyCents: number;        // what they pay us each month right now (our records)
  openInvoiceCents: number;    // ad invoices sent and not yet paid
}

const ACCOUNTS_SQL = `
  SELECT 'channel' AS type, c.id, c.name,
         (SELECT u.email FROM channel_members m JOIN users u ON u.id = m.user_id
           WHERE m.channel_id = c.id ORDER BY (m.role = 'owner') DESC, m.created_at LIMIT 1) AS email,
         c.stripe_customer_id, c.plan, c.plan_status, c.comp_plan, c.comp_until, c.comp_note,
         c.payment_failed_at, c.suspended_at,
         CASE WHEN c.stripe_subscription_id IS NOT NULL AND c.plan IN ('pro', 'plus')
              THEN CASE c.plan WHEN 'pro' THEN ${CHANNEL_PLANS.pro.monthlyCents} ELSE ${CHANNEL_PLANS.plus.monthlyCents} END
              ELSE 0 END AS monthly_cents,
         0 AS open_invoice_cents,
         c.created_at
    FROM channels c
  UNION ALL
  SELECT 'advertiser', a.id, a.name, a.email, a.stripe_customer_id, NULL, NULL, NULL, NULL, NULL, NULL, NULL,
         COALESCE((SELECT SUM(s.amount_cents) FROM sponsorships s
                    WHERE s.advertiser_id = a.id AND s.is_active AND s.billing = 'monthly'
                      AND (s.end_date IS NULL OR s.end_date >= CURRENT_DATE)), 0),
         COALESCE((SELECT SUM(i.amount_cents) FROM ad_invoices i
                    WHERE i.advertiser_id = a.id AND i.status = 'sent'), 0),
         a.created_at
    FROM advertisers a
  UNION ALL
  SELECT 'viewer', u.id, COALESCE(u.display_name, u.username, u.email), u.email, u.stripe_customer_id,
         u.subscription_plan::text, NULL, NULL, NULL, NULL, NULL, u.suspended_at, 0, 0, u.created_at
    FROM users u
   WHERE u.stripe_customer_id IS NOT NULL`;

interface AccountRow {
  type: AccountType; id: string; name: string; email: string | null; stripe_customer_id: string | null;
  plan: string | null; plan_status: string | null; comp_plan: string | null; comp_until: Date | null;
  comp_note: string | null; payment_failed_at: Date | null; suspended_at: Date | null;
  monthly_cents: string | number; open_invoice_cents: string | number;
}

const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);
const toAccount = (r: AccountRow): Account => ({
  type: r.type,
  id: r.id,
  name: r.name,
  email: r.email,
  stripeCustomerId: r.stripe_customer_id,
  plan: r.plan,
  planStatus: r.plan_status,
  compPlan: r.comp_plan,
  compUntil: iso(r.comp_until),
  compNote: r.comp_note,
  paymentFailedAt: iso(r.payment_failed_at),
  suspendedAt: iso(r.suspended_at),
  monthlyCents: Number(r.monthly_cents),
  openInvoiceCents: Number(r.open_invoice_cents),
});

/** Every billing account, newest and most urgent first. */
export async function listAccounts(opts: { type?: AccountType; q?: string; limit?: number }): Promise<Account[]> {
  const q = opts.q?.trim() ? `%${opts.q.trim().replace(/[%_\\]/g, (m) => `\\${m}`)}%` : null;
  const { rows } = await query<AccountRow>(
    `SELECT * FROM (${ACCOUNTS_SQL}) a
      WHERE ($1::text IS NULL OR a.type = $1)
        AND ($2::text IS NULL OR a.name ILIKE $2 OR a.email ILIKE $2 OR a.stripe_customer_id = $3)
      ORDER BY (a.payment_failed_at IS NOT NULL) DESC, (a.open_invoice_cents > 0) DESC,
               (a.monthly_cents > 0 OR a.comp_plan IS NOT NULL) DESC, a.created_at DESC
      LIMIT $4`,
    [opts.type ?? null, q, opts.q?.trim() ?? null, Math.min(opts.limit ?? 200, 500)]
  );
  return rows.map(toAccount);
}

export async function getAccount(type: AccountType, id: string): Promise<Account> {
  const { rows } = await query<AccountRow>(`SELECT * FROM (${ACCOUNTS_SQL}) a WHERE a.type = $1 AND a.id = $2`, [type, id]);
  if (!rows[0]) {
    if (type === "viewer") {
      // A viewer who has never paid has no Stripe customer yet, so isn't in the list.
      const u = await query<AccountRow>(
        `SELECT 'viewer' AS type, id, COALESCE(display_name, username, email) AS name, email, stripe_customer_id,
                subscription_plan::text AS plan, NULL AS plan_status, NULL AS comp_plan, NULL AS comp_until,
                NULL AS comp_note, NULL AS payment_failed_at, suspended_at, 0 AS monthly_cents, 0 AS open_invoice_cents
           FROM users WHERE id = $1`,
        [id]
      );
      if (u.rows[0]) return toAccount(u.rows[0]);
    }
    throw notFound("Account not found");
  }
  return toAccount(rows[0]);
}

/** Which account a Stripe customer belongs to. */
export async function accountsForCustomers(customerIds: string[]): Promise<Map<string, { type: AccountType; id: string; name: string }>> {
  const map = new Map<string, { type: AccountType; id: string; name: string }>();
  if (!customerIds.length) return map;
  const { rows } = await query<{ type: AccountType; id: string; name: string; stripe_customer_id: string }>(
    `SELECT type, id, name, stripe_customer_id FROM (${ACCOUNTS_SQL}) a WHERE a.stripe_customer_id = ANY($1)`,
    [customerIds]
  );
  for (const r of rows) map.set(r.stripe_customer_id, { type: r.type, id: r.id, name: r.name });
  return map;
}

/** The account's Stripe customer, made now if it doesn't have one yet. */
export async function ensureCustomer(a: Account): Promise<string> {
  if (a.stripeCustomerId) return a.stripeCustomerId;
  const customer = await stripe.customers.create({
    name: a.name,
    ...(a.email ? { email: a.email } : {}),
    metadata: a.type === "channel" ? { channelId: a.id } : a.type === "advertiser" ? { advertiserId: a.id } : { userId: a.id },
  });
  const table = a.type === "channel" ? "channels" : a.type === "advertiser" ? "advertisers" : "users";
  const { rows } = await query<{ stripe_customer_id: string }>(
    `UPDATE ${table} SET stripe_customer_id = COALESCE(stripe_customer_id, $2) WHERE id = $1 RETURNING stripe_customer_id`,
    [a.id, customer.id]
  );
  return rows[0]?.stripe_customer_id ?? customer.id;
}

const cents = (n: number | null | undefined) => n ?? 0;
const ts = (s: number | null | undefined) => (s ? new Date(s * 1000).toISOString() : null);

/** One account with what Stripe has billed and charged it. */
export async function accountDetail(type: AccountType, id: string) {
  const account = await getAccount(type, id);
  const local = await localRecords(account);
  const cust = account.stripeCustomerId;
  if (!cust || !stripeEnabled) {
    return { account, stripe: null, ...local };
  }
  const [customer, invoices, charges, subs] = await Promise.all([
    stripe.customers.retrieve(cust).catch(() => null),
    stripe.invoices.list({ customer: cust, limit: 24 }).catch(() => ({ data: [] as Stripe.Invoice[] })),
    stripe.charges.list({ customer: cust, limit: 24 }).catch(() => ({ data: [] as Stripe.Charge[] })),
    stripe.subscriptions.list({ customer: cust, status: "all", limit: 10 }).catch(() => ({ data: [] as Stripe.Subscription[] })),
  ]);
  const live = customer && !("deleted" in customer && customer.deleted) ? (customer as Stripe.Customer) : null;
  return {
    account,
    stripe: {
      customerId: cust,
      missing: !live,
      // Stripe keeps credit as a negative balance; shown here as credit.
      creditCents: live ? Math.max(0, -cents(live.balance)) : 0,
      owedBalanceCents: live ? Math.max(0, cents(live.balance)) : 0,
      dashboardUrl: `https://dashboard.stripe.com/customers/${cust}`,
      invoices: invoices.data.map((i) => ({
        id: i.id,
        number: i.number,
        status: i.status,
        description: i.lines?.data?.[0]?.description ?? i.description ?? null,
        totalCents: cents(i.total),
        amountDueCents: cents(i.amount_due),
        amountPaidCents: cents(i.amount_paid),
        attemptCount: i.attempt_count,
        nextAttempt: ts(i.next_payment_attempt),
        dueDate: ts(i.due_date),
        created: ts(i.created),
        hostedUrl: i.hosted_invoice_url ?? null,
        canRetry: i.status === "open",
      })),
      payments: charges.data.map((c) => ({
        id: c.id,
        description: c.description ?? (typeof c.invoice === "string" ? "Invoice payment" : null),
        amountCents: c.amount,
        refundedCents: c.amount_refunded,
        status: c.status,
        paid: c.paid,
        refunded: c.refunded,
        disputed: c.disputed,
        failureMessage: c.failure_message ?? null,
        card: c.payment_method_details?.card
          ? `${c.payment_method_details.card.brand ?? "card"} ending ${c.payment_method_details.card.last4}`
          : null,
        created: ts(c.created),
        receiptUrl: c.receipt_url ?? null,
      })),
      subscriptions: subs.data.map((s) => ({
        id: s.id,
        status: s.status,
        item: s.items.data[0]?.price?.nickname ?? s.items.data[0]?.price?.lookup_key ?? s.metadata.kind ?? "Subscription",
        amountCents: s.items.data.reduce((n, it) => n + cents(it.price?.unit_amount) * (it.quantity ?? 1), 0),
        interval: s.items.data[0]?.price?.recurring?.interval ?? null,
        currentPeriodEnd: ts(s.current_period_end),
        cancelAtPeriodEnd: s.cancel_at_period_end,
        canceledAt: ts(s.canceled_at),
      })),
    },
    ...local,
  };
}

async function localRecords(a: Account) {
  if (a.type === "advertiser") {
    const [inv, sp] = await Promise.all([
      query(
        `SELECT i.id, i.description, i.amount_cents, i.amount_refunded_cents, i.status, i.sent_at, i.paid_at,
                i.shares_paid_out_at, i.hosted_url, c.name AS channel_name
           FROM ad_invoices i LEFT JOIN channels c ON c.id = i.channel_id
          WHERE i.advertiser_id = $1 ORDER BY i.sent_at DESC LIMIT 50`,
        [a.id]
      ),
      query(
        `SELECT s.id, s.title, s.amount_cents, s.billing, s.start_date, s.end_date, s.is_active, s.package
           FROM sponsorships s WHERE s.advertiser_id = $1 ORDER BY s.created_at DESC LIMIT 50`,
        [a.id]
      ),
    ]);
    return { adInvoices: inv.rows, sponsorships: sp.rows };
  }
  if (a.type === "viewer") {
    const orders = await query(
      `SELECT id, order_number, status, subtotal_cents, created_at FROM orders
        WHERE buyer_id = $1 ORDER BY created_at DESC LIMIT 20`,
      [a.id]
    );
    return { orders: orders.rows };
  }
  return {};
}

// ── money tools ─────────────────────────────────────────────────────────────

const ownCustomer = (a: Account, customer: string | Stripe.Customer | Stripe.DeletedCustomer | null) => {
  const id = typeof customer === "string" ? customer : customer?.id;
  if (!a.stripeCustomerId || id !== a.stripeCustomerId) throw notFound("That isn’t this account’s");
};

export type RefundReason = "requested_by_customer" | "duplicate" | "fraudulent";

/** Refund all or part of one of the account's payments. */
export async function refundPayment(a: Account, chargeId: string, amountCents: number | undefined, reason: RefundReason, actorId: string) {
  const charge = await stripe.charges.retrieve(chargeId).catch(() => null);
  if (!charge) throw notFound("Payment not found");
  ownCustomer(a, charge.customer);
  if (!charge.paid || charge.status !== "succeeded") throw badRequest("Only a successful payment can be refunded", "NOT_REFUNDABLE");
  const left = charge.amount - charge.amount_refunded;
  if (left <= 0) throw badRequest("This payment is already fully refunded", "ALREADY_REFUNDED");
  const amount = amountCents ?? left;
  if (!Number.isInteger(amount) || amount < 1 || amount > left) {
    throw badRequest(`Refund between $0.01 and ${(left / 100).toFixed(2)}`, "BAD_AMOUNT");
  }
  const refund = await stripe.refunds.create(
    { charge: chargeId, amount, reason, metadata: { by: actorId, source: "admin_billing_hub" } },
    // A double click sends the same request, so Stripe makes one refund.
    { idempotencyKey: `admin-refund-${chargeId}-${charge.amount_refunded}-${amount}` }
  );
  const effects = await applyRefundEffects(chargeId);
  return { refundId: refund.id, amountCents: amount, status: refund.status, ...effects };
}

/**
 * Follow a refund through: an ad invoice's channel shares shrink (and shares
 * already paid to a channel are taken back), and a fully refunded shop order
 * is marked refunded. Safe to run more than once for the same charge, and
 * also run when Stripe reports a refund made in its dashboard.
 */
export async function applyRefundEffects(chargeId: string): Promise<{ sharesAdjusted: boolean; reversals: { channelId: string; cents: number; ok: boolean; error?: string }[] }> {
  const charge = await stripe.charges.retrieve(chargeId);
  const reversals: { channelId: string; cents: number; ok: boolean; error?: string }[] = [];
  let sharesAdjusted = false;

  if (charge.payment_intent && charge.refunded) {
    const pi = typeof charge.payment_intent === "string" ? charge.payment_intent : charge.payment_intent.id;
    const o = await query<{ id: string }>(
      "UPDATE orders SET status = 'refunded', updated_at = NOW() WHERE stripe_payment_intent_id = $1 AND status <> 'refunded' RETURNING id",
      [pi]
    );
    // The seller isn't owed for an order that was given back (unless already paid out).
    for (const r of o.rows) {
      await query("DELETE FROM creator_earnings WHERE source IN ('shop','haggle_referral') AND source_id = $1 AND NOT is_paid_out", [r.id]);
    }
    await refundDonationByIntent(pi, charge.amount_refunded);
  }

  const invoiceId = typeof charge.invoice === "string" ? charge.invoice : charge.invoice?.id ?? null;
  const toReverse: { channelId: string; transferId: string; cents: number; key: string }[] = [];
  await transaction(async (c) => {
    const { rows } = await c.query<{
      id: string; amount_cents: number; amount_refunded_cents: number; status: string;
      channel_shares: { channelId: string; percent: number; cents: number }[];
    }>(
      `SELECT id, amount_cents, amount_refunded_cents, status, channel_shares FROM ad_invoices
        WHERE stripe_charge_id = $1 OR ($2::text IS NOT NULL AND stripe_invoice_id = $2)
        LIMIT 1 FOR UPDATE`,
      [chargeId, invoiceId]
    );
    const inv = rows[0];
    if (!inv) return;
    const refundedNow = Math.min(charge.amount_refunded, inv.amount_cents);
    const delta = refundedNow - inv.amount_refunded_cents;
    if (delta <= 0) return;
    const before = inv.amount_cents - inv.amount_refunded_cents;
    const after = before - delta;
    const paid = await c.query<{ channel_id: string; cents: number; reversed_cents: number; stripe_transfer_id: string | null }>(
      "SELECT channel_id, cents, reversed_cents, stripe_transfer_id FROM channel_payout_items WHERE invoice_id = $1",
      [inv.id]
    );
    const paidBy = new Map(paid.rows.map((p) => [p.channel_id, p]));
    const shares = (inv.channel_shares ?? []).map((s) => {
      const item = paidBy.get(s.channelId);
      if (item) {
        // Already paid out: take back this refund's part of what was sent.
        const back = Math.round(((item.cents - item.reversed_cents) * delta) / before);
        if (back > 0 && item.stripe_transfer_id) {
          toReverse.push({ channelId: s.channelId, transferId: item.stripe_transfer_id, cents: back, key: `refund-${inv.id}-${s.channelId}-${refundedNow}` });
        }
        return s;
      }
      // Not paid out yet: the channel is now owed its share of what's left.
      return { ...s, cents: after <= 0 ? 0 : Math.round((s.cents * after) / before) };
    });
    await c.query(
      `UPDATE ad_invoices
          SET amount_refunded_cents = $2, channel_shares = $3,
              status = CASE WHEN $4 AND status = 'paid' THEN 'refunded' ELSE status END
        WHERE id = $1`,
      [inv.id, refundedNow, JSON.stringify(shares), after <= 0]
    );
    sharesAdjusted = true;
  });

  for (const r of toReverse) {
    try {
      await stripe.transfers.createReversal(
        r.transferId,
        { amount: r.cents, description: "Advertiser refund", metadata: { channelId: r.channelId, chargeId } },
        { idempotencyKey: r.key }
      );
      await query(
        `UPDATE channel_payout_items SET reversed_cents = reversed_cents + $3
          WHERE stripe_transfer_id = $1 AND channel_id = $2`,
        [r.transferId, r.channelId, r.cents]
      );
      reversals.push({ channelId: r.channelId, cents: r.cents, ok: true });
    } catch (err) {
      logger.warn({ chargeId, transfer: r.transferId, err: (err as Error).message }, "share reversal failed");
      reversals.push({ channelId: r.channelId, cents: r.cents, ok: false, error: ((err as Error).message ?? "").slice(0, 200) });
    }
  }
  return { sharesAdjusted, reversals };
}

/** Add credit that Stripe takes off the account's next invoices. */
export async function addCredit(a: Account, amountCents: number, note: string | null) {
  if (!Number.isInteger(amountCents) || amountCents < 100 || amountCents > 1_000_000) {
    throw badRequest("Credit between $1 and $10,000", "BAD_AMOUNT");
  }
  const customer = await ensureCustomer(a);
  const tx = await stripe.customers.createBalanceTransaction(customer, {
    amount: -amountCents,
    currency: "usd",
    description: note ? `Credit: ${note}`.slice(0, 350) : "Credit from Influence TV",
  });
  return { transactionId: tx.id, creditCents: Math.max(0, -tx.ending_balance) };
}

/** Cancel one of the account's subscriptions, now or at the end of the paid month. */
export async function cancelSubscription(a: Account, subId: string, atPeriodEnd: boolean) {
  const sub = await stripe.subscriptions.retrieve(subId).catch(() => null);
  if (!sub) throw notFound("Subscription not found");
  ownCustomer(a, sub.customer);
  if (sub.status === "canceled") throw badRequest("Already cancelled", "ALREADY_CANCELLED");
  const updated = atPeriodEnd
    ? await stripe.subscriptions.update(subId, { cancel_at_period_end: true })
    : await stripe.subscriptions.cancel(subId);
  return { status: updated.status, cancelAtPeriodEnd: updated.cancel_at_period_end };
}

/** Try a failed invoice again on the card the account has on file. */
export async function retryInvoice(a: Account, invoiceId: string) {
  const inv = await stripe.invoices.retrieve(invoiceId).catch(() => null);
  if (!inv) throw notFound("Invoice not found");
  ownCustomer(a, inv.customer);
  if (inv.status !== "open") throw badRequest("Only an unpaid invoice can be retried", "NOT_OPEN");
  try {
    const paid = await stripe.invoices.pay(invoiceId);
    return { status: paid.status, paid: paid.status === "paid" };
  } catch (err) {
    const msg = (err as { raw?: { message?: string }; message?: string }).raw?.message ?? (err as Error).message;
    throw badRequest(`The card was not charged: ${msg}`, "PAYMENT_FAILED");
  }
}

// ── comps ───────────────────────────────────────────────────────────────────

/** Give a channel a paid plan for free, until a date or until it's ended. */
export async function compChannel(channelId: string, plan: "pro" | "plus", until: Date | null, note: string | null, actorId: string) {
  if (until && until.getTime() <= Date.now()) throw badRequest("The end date has to be in the future", "BAD_DATE");
  const { rows } = await query<{ id: string }>(
    `UPDATE channels
        SET comp_plan = $2, comp_until = $3, comp_note = $4, comp_by = $5, comp_at = NOW(),
            plan = $2, is_paying = true, plan_status = 'comped', payment_failed_at = NULL
      WHERE id = $1
        AND NOT (stripe_subscription_id IS NOT NULL AND plan_status IN ('active', 'trialing', 'past_due'))
      RETURNING id`,
    [channelId, plan, until, note, actorId]
  );
  if (!rows[0]) {
    const exists = await query("SELECT 1 FROM channels WHERE id = $1", [channelId]);
    if (!exists.rowCount) throw notFound("Channel not found");
    throw badRequest("This channel pays for its plan. Cancel the paid plan first, then comp it.", "HAS_PAID_PLAN");
  }
}

/** End a channel's comp. A channel that has since started paying keeps its paid plan. */
export async function endComp(channelId: string): Promise<boolean> {
  const { rowCount } = await query(
    `UPDATE channels
        SET plan = CASE WHEN plan_status = 'comped' THEN 'partner' ELSE plan END,
            is_paying = CASE WHEN plan_status = 'comped' THEN false ELSE is_paying END,
            plan_status = CASE WHEN plan_status = 'comped' THEN NULL ELSE plan_status END,
            comp_plan = NULL, comp_until = NULL, comp_note = NULL, comp_by = NULL, comp_at = NULL
      WHERE id = $1 AND comp_plan IS NOT NULL`,
    [channelId]
  );
  if (rowCount) await enforcePlanLimits(channelId);
  return !!rowCount;
}

/** Hourly: comps whose end date has passed. */
export async function expireComps(): Promise<number> {
  const { rows } = await query<{ id: string }>("SELECT id FROM channels WHERE comp_until IS NOT NULL AND comp_until <= NOW()");
  for (const r of rows) await endComp(r.id);
  return rows.length;
}

// ── failed payments ─────────────────────────────────────────────────────────

/** Unpaid invoices Stripe has tried to charge, and channels in their grace period. */
export async function failedPayments(graceDays: number) {
  const [open, channels] = await Promise.all([
    stripeEnabled
      ? stripe.invoices
          .list({ status: "open", limit: 100, expand: ["data.payment_intent"] })
          .then((r) => r.data)
          .catch(() => [] as Stripe.Invoice[])
      : Promise.resolve([] as Stripe.Invoice[]),
    query<{ id: string; name: string; plan: string; payment_failed_at: Date }>(
      "SELECT id, name, plan, payment_failed_at FROM channels WHERE payment_failed_at IS NOT NULL ORDER BY payment_failed_at"
    ),
  ]);
  const failed = open.filter((i) => i.attempt_count > 0 || (i.due_date && i.due_date * 1000 < Date.now()));
  const owners = await accountsForCustomers([...new Set(failed.map((i) => (typeof i.customer === "string" ? i.customer : i.customer?.id ?? "")).filter(Boolean))]);
  return {
    invoices: failed.map((i) => {
      const cust = typeof i.customer === "string" ? i.customer : i.customer?.id ?? "";
      const pi = typeof i.payment_intent === "object" && i.payment_intent ? i.payment_intent : null;
      return {
        invoiceId: i.id,
        number: i.number,
        amountDueCents: i.amount_due,
        attemptCount: i.attempt_count,
        nextAttempt: ts(i.next_payment_attempt),
        dueDate: ts(i.due_date),
        created: ts(i.created),
        reason: pi?.last_payment_error?.message ?? null,
        hostedUrl: i.hosted_invoice_url ?? null,
        customerName: i.customer_name ?? i.customer_email ?? null,
        account: owners.get(cust) ?? null,
      };
    }),
    channels: channels.rows.map((c) => ({
      channelId: c.id,
      name: c.name,
      plan: c.plan,
      failedAt: iso(c.payment_failed_at),
      actionOn: new Date(new Date(c.payment_failed_at).getTime() + graceDays * 86_400_000).toISOString(),
    })),
  };
}
