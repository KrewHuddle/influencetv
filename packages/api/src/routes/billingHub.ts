import { Router, type Router as ExpressRouter } from "express";
import { z } from "zod";
import { query } from "../config/database";
import { stripeEnabled } from "../config/stripe";
import { authenticate } from "../middleware/auth";
import { requireRole } from "../middleware/requireRole";
import { isUuid } from "../middleware/channelAccess";
import { badRequest, notFound } from "../middleware/errorHandler";
import { asyncHandler } from "../utils/asyncHandler";
import { ok } from "../utils/response";
import { validateBody } from "../utils/validate";
import { PAYMENT_GRACE_DAYS } from "../services/channelStatus";
import {
  ACCOUNT_TYPES,
  accountDetail,
  addCredit,
  cancelSubscription,
  compChannel,
  endComp,
  failedPayments,
  getAccount,
  listAccounts,
  refundPayment,
  retryInvoice,
  type AccountType,
} from "../services/billingHub";
import type { AuthedRequest } from "../types";

// /api/billing/admin/hub — the admin billing hub. Staff can look; money
// moves only for super admins, and every move goes in the audit log.

const router: ExpressRouter = Router();
router.use(authenticate, requireRole("channel_manager"));
const superOnly = requireRole("super_admin");

const needStripe = () => {
  if (!stripeEnabled) throw badRequest("Payments are not set up yet", "STRIPE_DISABLED");
};

const accountType = (t: string): AccountType => {
  if (!(ACCOUNT_TYPES as string[]).includes(t)) throw notFound("Account not found");
  return t as AccountType;
};
const accountParams = (req: AuthedRequest) => {
  const type = accountType(req.params.type);
  if (!isUuid(req.params.id)) throw notFound("Account not found");
  return { type, id: req.params.id };
};

async function audit(req: AuthedRequest, action: string, type: AccountType, id: string, data: Record<string, unknown>) {
  await query(
    `INSERT INTO audit_log (admin_id, action, target_type, target_id, new_values, ip_address, user_agent)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [req.user!.id, `billing.${action}`, type, id, JSON.stringify(data), req.ip ?? null, req.headers["user-agent"] ?? null]
  ).catch(() => undefined);
}

const stripeMessage = (err: unknown) =>
  (err as { raw?: { message?: string } }).raw?.message ?? (err as Error).message ?? "Stripe refused that";

/** Stripe's own refusals become a readable 400 instead of a 500. */
async function viaStripe<T>(fn: () => Promise<T>) {
  try {
    return await fn();
  } catch (err) {
    if ((err as { type?: string }).type?.startsWith?.("Stripe")) throw badRequest(stripeMessage(err), "STRIPE_ERROR");
    throw err;
  }
}

// GET /accounts?type=&q=
router.get(
  "/accounts",
  asyncHandler(async (req, res) => {
    const type = typeof req.query.type === "string" && req.query.type ? accountType(req.query.type) : undefined;
    const q = typeof req.query.q === "string" ? req.query.q.slice(0, 100) : undefined;
    ok(res, await listAccounts({ type, q }));
  })
);

// GET /accounts/:type/:id — the account with its Stripe invoices, payments and subscriptions.
router.get(
  "/accounts/:type/:id",
  asyncHandler(async (req: AuthedRequest, res) => {
    const { type, id } = accountParams(req);
    ok(res, await accountDetail(type, id));
  })
);

// GET /failed — payments that didn't go through.
router.get(
  "/failed",
  asyncHandler(async (_req, res) => {
    ok(res, { ...(await failedPayments(PAYMENT_GRACE_DAYS)), graceDays: PAYMENT_GRACE_DAYS });
  })
);

// GET /activity — every billing action taken here.
router.get(
  "/activity",
  asyncHandler(async (_req, res) => {
    const { rows } = await query(
      `SELECT a.id, a.action, a.target_type, a.target_id, a.new_values, a.created_at,
              COALESCE(u.display_name, u.email) AS admin_name,
              COALESCE(c.name, ad.name, COALESCE(v.display_name, v.email)) AS account_name
         FROM audit_log a
         LEFT JOIN users u ON u.id = a.admin_id
         LEFT JOIN channels c ON a.target_type = 'channel' AND c.id = a.target_id
         LEFT JOIN advertisers ad ON a.target_type = 'advertiser' AND ad.id = a.target_id
         LEFT JOIN users v ON a.target_type = 'viewer' AND v.id = a.target_id
        WHERE a.action LIKE 'billing.%'
        ORDER BY a.created_at DESC LIMIT 100`
    );
    ok(res, rows);
  })
);

// POST /accounts/:type/:id/refund  { chargeId, amountCents?, reason, note? }
router.post(
  "/accounts/:type/:id/refund",
  superOnly,
  validateBody(
    z.object({
      chargeId: z.string().regex(/^(ch|py)_[A-Za-z0-9]+$/),
      amountCents: z.number().int().positive().optional(),
      reason: z.enum(["requested_by_customer", "duplicate", "fraudulent"]).default("requested_by_customer"),
      note: z.string().max(500).optional(),
    }).strict()
  ),
  asyncHandler(async (req: AuthedRequest, res) => {
    needStripe();
    const { type, id } = accountParams(req);
    const account = await getAccount(type, id);
    const b = req.body as { chargeId: string; amountCents?: number; reason: "requested_by_customer" | "duplicate" | "fraudulent"; note?: string };
    const result = await viaStripe(() => refundPayment(account, b.chargeId, b.amountCents, b.reason, req.user!.id));
    await audit(req, "refund", type, id, { chargeId: b.chargeId, refundId: result.refundId, amountCents: result.amountCents, reason: b.reason, note: b.note ?? null, reversals: result.reversals });
    ok(res, result);
  })
);

// POST /accounts/:type/:id/credit  { amountCents, note? }
router.post(
  "/accounts/:type/:id/credit",
  superOnly,
  validateBody(z.object({ amountCents: z.number().int().positive(), note: z.string().max(300).optional() }).strict()),
  asyncHandler(async (req: AuthedRequest, res) => {
    needStripe();
    const { type, id } = accountParams(req);
    const account = await getAccount(type, id);
    const result = await viaStripe(() => addCredit(account, req.body.amountCents, req.body.note?.trim() || null));
    await audit(req, "credit", type, id, { amountCents: req.body.amountCents, note: req.body.note ?? null, transactionId: result.transactionId });
    ok(res, result);
  })
);

// POST /accounts/:type/:id/subscriptions/:subId/cancel  { atPeriodEnd }
router.post(
  "/accounts/:type/:id/subscriptions/:subId/cancel",
  superOnly,
  validateBody(z.object({ atPeriodEnd: z.boolean().default(true), note: z.string().max(500).optional() }).strict()),
  asyncHandler(async (req: AuthedRequest, res) => {
    needStripe();
    const { type, id } = accountParams(req);
    if (!/^sub_[A-Za-z0-9]+$/.test(req.params.subId)) throw notFound("Subscription not found");
    const account = await getAccount(type, id);
    const result = await viaStripe(() => cancelSubscription(account, req.params.subId, req.body.atPeriodEnd));
    await audit(req, "cancel_subscription", type, id, { subscriptionId: req.params.subId, atPeriodEnd: req.body.atPeriodEnd, note: req.body.note ?? null });
    ok(res, result);
  })
);

// POST /accounts/:type/:id/invoices/:invoiceId/retry
router.post(
  "/accounts/:type/:id/invoices/:invoiceId/retry",
  superOnly,
  asyncHandler(async (req: AuthedRequest, res) => {
    needStripe();
    const { type, id } = accountParams(req);
    if (!/^in_[A-Za-z0-9]+$/.test(req.params.invoiceId)) throw notFound("Invoice not found");
    const account = await getAccount(type, id);
    const result = await viaStripe(() => retryInvoice(account, req.params.invoiceId));
    await audit(req, "retry_invoice", type, id, { invoiceId: req.params.invoiceId, paid: result.paid });
    ok(res, result);
  })
);

// POST /accounts/channel/:id/comp  { plan, until?, note? } — a paid plan for free.
router.post(
  "/accounts/channel/:id/comp",
  superOnly,
  validateBody(
    z.object({
      plan: z.enum(["pro", "plus"]),
      until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
      note: z.string().max(1000).optional(),
    }).strict()
  ),
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!isUuid(req.params.id)) throw notFound("Channel not found");
    const until = req.body.until ? new Date(`${req.body.until}T23:59:59Z`) : null;
    await compChannel(req.params.id, req.body.plan, until, req.body.note?.trim() || null, req.user!.id);
    await audit(req, "comp", "channel", req.params.id, { plan: req.body.plan, until: req.body.until ?? null, note: req.body.note ?? null });
    ok(res, { comped: true });
  })
);

// DELETE /accounts/channel/:id/comp
router.delete(
  "/accounts/channel/:id/comp",
  superOnly,
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!isUuid(req.params.id)) throw notFound("Channel not found");
    if (!(await endComp(req.params.id))) throw notFound("This channel has no comp");
    await audit(req, "end_comp", "channel", req.params.id, {});
    ok(res, { ended: true });
  })
);

export default router;
