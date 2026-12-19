import { Router, type Router as ExpressRouter } from "express";
import { z } from "zod";
import { query } from "../config/database";
import { stripe, stripeEnabled } from "../config/stripe";
import { env } from "../config/env";
import { sendEmail } from "../config/email";
import { authenticate, clearUserCache } from "../middleware/auth";
import { requireRole } from "../middleware/requireRole";
import { validateBody } from "../utils/validate";
import { asyncHandler } from "../utils/asyncHandler";
import { ok } from "../utils/response";
import { AppError, badRequest, notFound } from "../middleware/errorHandler";
import type { AuthedRequest } from "../types";
import { sellerPayoutsReady } from "../services/sellerPayouts";

/**
 * Haggle TV sellers. Anyone with an account can apply to sell; the network
 * reviews the application, and the seller connects a Stripe payout account so
 * buyers' money goes to them (minus the network's fee) at checkout.
 */
const router: ExpressRouter = Router();
const conflict = (message: string, code: string) => new AppError(409, message, code);

type SellerStatus = "none" | "pending" | "approved" | "rejected" | "suspended";

interface SellerRow {
  seller_status: SellerStatus;
  seller_business_name: string | null;
  seller_about: string | null;
  seller_applied_at: string | null;
  seller_review_note: string | null;
  stripe_account_id: string | null;
  email: string;
  display_name: string | null;
  role: string;
}

async function loadSeller(userId: string): Promise<SellerRow> {
  const { rows } = await query<SellerRow>(
    `SELECT seller_status, seller_business_name, seller_about, seller_applied_at, seller_review_note,
            stripe_account_id, email, display_name, role
     FROM users WHERE id = $1`,
    [userId]
  );
  if (!rows[0]) throw notFound("Account not found");
  return rows[0];
}

/** Payout state straight from Stripe (null when no account yet or Stripe is off). */
async function payoutState(accountId: string | null) {
  if (!accountId || !stripeEnabled) return { connected: false, chargesEnabled: false, detailsSubmitted: false };
  try {
    const a = await stripe.accounts.retrieve(accountId);
    return { connected: true, chargesEnabled: Boolean(a.charges_enabled), detailsSubmitted: Boolean(a.details_submitted) };
  } catch {
    return { connected: true, chargesEnabled: false, detailsSubmitted: false };
  }
}

// GET /api/sellers/me — application and payout status.
router.get(
  "/me",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    const s = await loadSeller(req.user!.id);
    ok(res, {
      status: s.seller_status,
      businessName: s.seller_business_name,
      about: s.seller_about,
      appliedAt: s.seller_applied_at,
      reviewNote: s.seller_review_note,
      payouts: { ...(await payoutState(s.stripe_account_id)), ready: await sellerPayoutsReady(req.user!.id, { fresh: true }) },
      feePercent: 12,
    });
  })
);

const applyBody = z.object({
  businessName: z.string().trim().min(2).max(200),
  about: z.string().trim().min(10).max(2000),
});

// POST /api/sellers/apply — ask to sell on Haggle TV.
router.post(
  "/apply",
  authenticate,
  validateBody(applyBody),
  asyncHandler(async (req: AuthedRequest, res) => {
    const b = req.body as z.infer<typeof applyBody>;
    const s = await loadSeller(req.user!.id);
    if (s.seller_status === "approved") throw conflict("You can already sell", "ALREADY_SELLER");
    if (s.seller_status === "suspended") throw conflict("Your shop is suspended; contact support", "SUSPENDED");
    await query(
      `UPDATE users SET seller_status = 'pending', seller_business_name = $2, seller_about = $3,
         seller_applied_at = NOW(), seller_review_note = NULL
       WHERE id = $1`,
      [req.user!.id, b.businessName, b.about]
    );
    // Tell the network team there's an application to review.
    void notifyAdminsOfApplication(b.businessName, b.about, s.email).catch(() => undefined);
    ok(res, { status: "pending" });
  })
);

// POST /api/sellers/connect — Stripe payout onboarding (or its dashboard once set up).
router.post(
  "/connect",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!stripeEnabled) throw badRequest("Payments are not set up yet", "STRIPE_OFF");
    const s = await loadSeller(req.user!.id);
    if (s.seller_status !== "approved" && s.seller_status !== "pending") {
      throw badRequest("Apply to sell first", "NOT_SELLER");
    }
    let accountId = s.stripe_account_id;
    if (!accountId) {
      const acct = await stripe.accounts.create({
        type: "express",
        country: "US",
        email: s.email,
        business_profile: {
          name: s.seller_business_name ?? s.display_name ?? undefined,
          url: `${env.FRONTEND_URL}/shop/${req.user!.id}`,
        },
        capabilities: { card_payments: { requested: true }, transfers: { requested: true } },
        metadata: { userId: req.user!.id, purpose: "haggle_seller" },
      });
      accountId = acct.id;
      await query("UPDATE users SET stripe_account_id = $2 WHERE id = $1", [req.user!.id, accountId]);
    }
    const state = await payoutState(accountId);
    if (state.detailsSubmitted) {
      const login = await stripe.accounts.createLoginLink(accountId);
      ok(res, { url: login.url });
      return;
    }
    const back = `${env.FRONTEND_URL}/sell`;
    const link = await stripe.accountLinks.create({
      account: accountId,
      type: "account_onboarding",
      refresh_url: `${back}?payouts=retry`,
      return_url: `${back}?payouts=done`,
    });
    ok(res, { url: link.url });
  })
);

// ─────────── network review ───────────
const admin = [authenticate, requireRole("super_admin")] as const;

// GET /api/sellers/applications?status=pending
router.get(
  "/applications",
  ...admin,
  asyncHandler(async (req, res) => {
    const status = typeof req.query.status === "string" ? req.query.status : "pending";
    const { rows } = await query(
      `SELECT id, email, display_name, username, seller_status AS status, seller_business_name AS business_name,
              seller_about AS about, seller_applied_at AS applied_at, seller_review_note AS review_note,
              stripe_account_id IS NOT NULL AS payouts_started, seller_payouts_ready AS payouts_ready,
              (SELECT COUNT(*)::int FROM products p WHERE p.seller_id = users.id AND p.status = 'approved') AS products
       FROM users WHERE seller_status = $1 ORDER BY seller_applied_at DESC NULLS LAST LIMIT 200`,
      [status]
    );
    // Ask Stripe about sellers who started payouts but aren't marked ready yet.
    for (const r of rows.filter((x) => x.payouts_started && !x.payouts_ready).slice(0, 30)) {
      r.payouts_ready = await sellerPayoutsReady(r.id);
    }
    ok(res, { items: rows });
  })
);

const reviewBody = z.object({ note: z.string().trim().max(1000).optional() });

async function review(userId: string, status: SellerStatus, note: string | null) {
  const s = await loadSeller(userId);
  await query(
    `UPDATE users SET seller_status = $2, seller_review_note = $3, seller_reviewed_at = NOW(),
       role = CASE WHEN $2 = 'approved' AND role = 'viewer_free' THEN 'seller'::user_role ELSE role END
     WHERE id = $1`,
    [userId, status, note]
  );
  // Suspended sellers' products come off the shelf.
  if (status === "suspended") {
    await query("UPDATE products SET status = 'archived', updated_at = NOW() WHERE seller_id = $1 AND status = 'approved'", [userId]);
  }
  await clearUserCache(userId).catch(() => undefined);
  const name = s.seller_business_name ?? s.display_name ?? "there";
  const site = env.FRONTEND_URL;
  const msg =
    status === "approved"
      ? {
          subject: "You're approved to sell on Haggle TV",
          html: `<p>Hi ${escapeHtml(name)},</p><p>Your Haggle TV shop is approved. Next, connect your payout account and add your first product:</p><p><a href="${site}/sell">${site}/sell</a></p>`,
        }
      : status === "rejected"
        ? {
            subject: "Your Haggle TV seller application",
            html: `<p>Hi ${escapeHtml(name)},</p><p>We can't approve your Haggle TV shop right now.${note ? ` ${escapeHtml(note)}` : ""}</p><p>You can update your application and apply again at <a href="${site}/sell">${site}/sell</a>.</p>`,
          }
        : {
            subject: "Your Haggle TV shop is paused",
            html: `<p>Hi ${escapeHtml(name)},</p><p>Your Haggle TV shop has been paused and its products taken down.${note ? ` ${escapeHtml(note)}` : ""}</p><p>Reply to this email to talk with us.</p>`,
          };
  await sendEmail(s.email, msg.subject, msg.html, msg.html.replace(/<[^>]+>/g, " ")).catch(() => undefined);
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

for (const [path, status] of [
  ["approve", "approved"],
  ["reject", "rejected"],
  ["suspend", "suspended"],
] as const) {
  router.post(
    `/:userId/${path}`,
    ...admin,
    validateBody(reviewBody),
    asyncHandler(async (req, res) => {
      await review(req.params.userId, status, (req.body as z.infer<typeof reviewBody>).note ?? null);
      ok(res, { status });
    })
  );
}

export default router;

async function notifyAdminsOfApplication(businessName: string, about: string, email: string): Promise<void> {
  const { rows } = await query<{ email: string }>("SELECT email FROM users WHERE role = 'super_admin' AND email IS NOT NULL");
  const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  const link = `${env.FRONTEND_URL}/admin/sellers`;
  const html = `<p><strong>${esc(businessName)}</strong> (${esc(email)}) applied to sell on Haggle TV.</p>
<p>${esc(about).slice(0, 1000)}</p>
<p><a href="${link}">Review it in Admin → Sellers</a></p>`;
  for (const r of rows) {
    await sendEmail(r.email, `New Haggle TV seller application: ${businessName}`, html, html.replace(/<[^>]+>/g, " ")).catch(() => undefined);
  }
}
