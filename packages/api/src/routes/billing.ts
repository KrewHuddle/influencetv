import { Router, type Router as ExpressRouter } from "express";
import { z } from "zod";
import { query } from "../config/database";
import { stripe, stripeEnabled, createCheckout } from "../config/stripe";
import { env } from "../config/env";
import {
  CHANNEL_PLANS,
  SPONSOR_PACKAGES,
  VIEWS,
  WHITELABEL,
  viewsPriceCents,
  type ChannelPlan,
  type SponsorPackage,
} from "../config/pricing";
import { authenticate } from "../middleware/auth";
import { requireRole } from "../middleware/requireRole";
import { isUuid, requireChannelAccess, type ChannelScopedRequest } from "../middleware/channelAccess";
import { badRequest, notFound } from "../middleware/errorHandler";
import { asyncHandler } from "../utils/asyncHandler";
import { ok } from "../utils/response";
import { validateBody } from "../utils/validate";
import { priceIdFor } from "../services/stripeCatalog";
import { channelPortalConfig } from "../services/stripePortal";
import { createChannelWithOwner } from "../services/channelOnboarding";
import {
  nextPayoutDate,
  owedByChannel,
  payAllChannels,
  payChannel,
  payoutHistory,
  PAYOUT_HOLD_DAYS,
  PAYOUT_MIN_CENTS,
} from "../services/payouts";
import { applicationDeclinedEmail, sendEmail } from "../config/email";
import type { AuthedRequest } from "../types";
import billingHubRoutes from "./billingHub";
import { featuresFor } from "../services/planLimits";

const router: ExpressRouter = Router();

const needStripe = () => {
  if (!stripeEnabled) throw badRequest("Payments are not set up yet", "STRIPE_DISABLED");
};

// ── public rate card ────────────────────────────────────────────────────────
// GET /api/billing/rate-card
router.get(
  "/rate-card",
  asyncHandler(async (_req, res) => {
    const channels = await query<{ id: string; name: string; slug: string }>(
      `SELECT id, name, slug FROM channels
        WHERE status <> 'maintenance'
        ORDER BY is_main DESC, name ASC`
    );
    ok(res, {
      sponsorships: Object.entries(SPONSOR_PACKAGES).map(([id, p]) => ({
        id,
        name: p.name,
        monthlyCents: p.monthlyCents,
        needsChannel: p.needsChannel,
        needsShow: p.needsShow,
        features: p.features,
      })),
      views: VIEWS,
      channelPlans: Object.entries(CHANNEL_PLANS).map(([id, p]) => ({
        id,
        name: p.name,
        monthlyCents: p.monthlyCents,
        adSharePercent: p.adSharePercent,
        features: p.features,
      })),
      whitelabel: {
        embed: { name: WHITELABEL.embed.name, monthlyCents: WHITELABEL.embed.monthlyCents, setupCents: 0, features: WHITELABEL.embed.features },
        apps: { name: WHITELABEL.apps.name, monthlyCents: WHITELABEL.apps.monthlyCents, setupCents: WHITELABEL.apps.setupCents, features: WHITELABEL.apps.features },
        networkAdCutPercent: WHITELABEL.networkAdCutPercent,
      },
      channels: channels.rows,
    });
  })
);

// ── advertisers buy from the Advertise page ─────────────────────────────────
const adOrderSchema = z
  .object({
    package: z.enum(["show", "channel", "network", "views"]),
    channelId: z.string().uuid().optional(),
    showName: z.string().trim().min(1).max(255).optional(),
    impressions: z.coerce.number().int().positive().max(VIEWS.maxImpressions).optional(),
    businessName: z.string().trim().min(2).max(255),
    contactName: z.string().trim().max(255).optional(),
    email: z.string().trim().email().max(255),
    phone: z.string().trim().max(50).optional(),
    notes: z.string().trim().max(2000).optional(),
  })
  .strict();

// POST /api/billing/ad-orders → { checkoutUrl }
router.post(
  "/ad-orders",
  validateBody(adOrderSchema),
  asyncHandler(async (req, res) => {
    needStripe();
    const b = req.body as z.infer<typeof adOrderSchema>;
    let amountCents: number;
    let lineItem: { price: string; quantity: number } | { price_data: object; quantity: number };
    let description: string;

    if (b.package === "views") {
      if (!b.impressions) throw badRequest("Choose how many views", "NO_IMPRESSIONS");
      amountCents = viewsPriceCents(b.impressions);
      if (amountCents < VIEWS.minCents) {
        throw badRequest(`The smallest order is $${VIEWS.minCents / 100}`, "BELOW_MINIMUM");
      }
      description = `${b.impressions.toLocaleString("en-US")} ad views on Influence TV`;
      lineItem = {
        quantity: 1,
        price_data: { currency: "usd", unit_amount: amountCents, product_data: { name: description } },
      };
    } else {
      const pkg = SPONSOR_PACKAGES[b.package as SponsorPackage];
      if (pkg.needsChannel && !b.channelId) throw badRequest("Choose a channel", "NO_CHANNEL");
      if (pkg.needsShow && !b.showName) throw badRequest("Name the show you want to sponsor", "NO_SHOW");
      amountCents = pkg.monthlyCents;
      description = pkg.name;
      lineItem = { price: await priceIdFor(pkg.lookupKey), quantity: 1 };
    }

    if (b.channelId && (b.package === "show" || b.package === "channel")) {
      const ch = await query("SELECT 1 FROM channels WHERE id = $1", [b.channelId]);
      if (!ch.rowCount) throw notFound("Channel not found");
    }

    const { rows } = await query<{ id: string }>(
      `INSERT INTO ad_orders
         (package, channel_id, show_name, impressions, amount_cents,
          business_name, contact_name, email, phone, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [
        b.package,
        b.package === "show" || b.package === "channel" ? b.channelId : null,
        b.package === "show" ? b.showName : null,
        b.package === "views" ? b.impressions : null,
        amountCents,
        b.businessName,
        b.contactName ?? null,
        b.email.toLowerCase(),
        b.phone ?? null,
        b.notes ?? null,
      ]
    );
    const orderId = rows[0].id;
    const meta = { kind: "ad_order", orderId, package: b.package };
    const recurring = b.package !== "views";

    const session = await createCheckout({
      mode: recurring ? "subscription" : "payment",
      customer_email: b.email,
      line_items: [lineItem as never],
      allow_promotion_codes: true,
      billing_address_collection: "required",
      success_url: `${env.FRONTEND_URL}/advertise?paid=1`,
      cancel_url: `${env.FRONTEND_URL}/advertise?cancelled=1`,
      metadata: meta,
      ...(recurring
        ? { subscription_data: { metadata: meta, description } }
        : {
            customer_creation: "always" as const,
            payment_method_types: ["card" as const],
            payment_intent_data: { metadata: meta, description },
          }),
    });
    await query("UPDATE ad_orders SET stripe_checkout_session_id = $1 WHERE id = $2", [session.id, orderId]);
    ok(res, { checkoutUrl: session.url }, 201);
  })
);

// ── channel plans ───────────────────────────────────────────────────────────
// Billing stays open while a channel is suspended, so it can pay to come back.
const anyMember = requireChannelAccess({ allowSuspended: true });
const ownerOnly = requireChannelAccess({ ownerOnly: true, allowSuspended: true });

// GET /api/billing/channels/:channelId/plan
router.get(
  "/channels/:channelId/plan",
  authenticate,
  anyMember,
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    const { rows } = await query<{ plan: ChannelPlan; plan_status: string | null; stripe_subscription_id: string | null; is_paying: boolean; comp_until: Date | null; is_network: boolean; is_main: boolean; mode: string }>(
      "SELECT plan, plan_status, stripe_subscription_id, is_paying, comp_until, is_network, is_main, mode FROM channels WHERE id = $1",
      [req.params.channelId]
    );
    const c = rows[0];
    ok(res, {
      plan: c.plan,
      status: c.plan_status,
      hasBilling: Boolean(c.stripe_subscription_id),
      isPaying: c.is_paying,
      // Given the plan free by the network (no card, no bill).
      comped: c.plan_status === "comped",
      compUntil: c.comp_until,
      // Run by Influence TV itself: every feature, no plan.
      isNetwork: c.is_network,
      isMain: c.is_main,
      mode: c.mode,
      features: featuresFor(c.plan, c.is_network),
      access: req.channelAccess,
    });
  })
);

// POST /api/billing/channels/:channelId/plan  { plan: "pro" | "plus" } → { url }
// A channel with no subscription goes to checkout; one with a subscription
// goes to its billing page, where it can switch plans or cancel.
router.post(
  "/channels/:channelId/plan",
  authenticate,
  ownerOnly,
  validateBody(z.object({ plan: z.enum(["pro", "plus"]), from: z.enum(["setup"]).optional() }).strict()),
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    needStripe();
    const plan = req.body.plan as "pro" | "plus";
    const channelId = req.params.channelId;
    const { rows } = await query<{ name: string; stripe_customer_id: string | null; stripe_subscription_id: string | null }>(
      "SELECT name, stripe_customer_id, stripe_subscription_id FROM channels WHERE id = $1",
      [channelId]
    );
    const ch = rows[0];

    let customerId = ch.stripe_customer_id;
    if (!customerId) {
      const customer = await stripe.customers.create({
        name: ch.name,
        email: req.user!.email,
        metadata: { channelId },
      });
      customerId = customer.id;
      await query("UPDATE channels SET stripe_customer_id = $1 WHERE id = $2", [customerId, channelId]);
    }

    // From the setup wizard: come back to it, not to the Plan tab.
    const returnUrl = req.body.from === "setup"
      ? `${env.FRONTEND_URL}/studio/channels/${channelId}/setup?step=plan`
      : `${env.FRONTEND_URL}/studio/channels/${channelId}?tab=plan`;
    if (ch.stripe_subscription_id) {
      const portal = await stripe.billingPortal.sessions.create({
        customer: customerId,
        configuration: await channelPortalConfig(),
        return_url: returnUrl,
      });
      ok(res, { url: portal.url });
      return;
    }

    const meta = { kind: "channel_plan", channelId, plan };
    const session = await createCheckout({
      mode: "subscription",
      customer: customerId,
      line_items: [{ price: await priceIdFor(CHANNEL_PLANS[plan].lookupKey!), quantity: 1 }],
      allow_promotion_codes: true,
      success_url: `${returnUrl}&upgraded=1`,
      cancel_url: returnUrl,
      metadata: meta,
      subscription_data: { metadata: meta },
    });
    ok(res, { url: session.url });
  })
);

// POST /api/billing/channels/:channelId/portal → { url }
router.post(
  "/channels/:channelId/portal",
  authenticate,
  ownerOnly,
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    needStripe();
    const { rows } = await query<{ stripe_customer_id: string | null }>(
      "SELECT stripe_customer_id FROM channels WHERE id = $1",
      [req.params.channelId]
    );
    if (!rows[0]?.stripe_customer_id) throw badRequest("This channel has no billing yet", "NO_BILLING");
    const portal = await stripe.billingPortal.sessions.create({
      customer: rows[0].stripe_customer_id,
      configuration: await channelPortalConfig(),
      return_url: `${env.FRONTEND_URL}/studio/channels/${req.params.channelId}?tab=plan`,
    });
    ok(res, { url: portal.url });
  })
);

// ── channel payouts (Stripe Express account owned by the channel) ───────────
const refreshPayouts = async (channelId: string, accountId: string) => {
  const acct = await stripe.accounts.retrieve(accountId);
  const enabled = Boolean(acct.payouts_enabled);
  await query("UPDATE channels SET payouts_enabled = $2 WHERE id = $1", [channelId, enabled]);
  return { connected: true, payoutsEnabled: enabled, detailsSubmitted: Boolean(acct.details_submitted) };
};

// GET /api/billing/channels/:channelId/payouts
router.get(
  "/channels/:channelId/payouts",
  authenticate,
  anyMember,
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    const { rows } = await query<{ stripe_account_id: string | null }>(
      "SELECT stripe_account_id FROM channels WHERE id = $1",
      [req.params.channelId]
    );
    const id = rows[0]?.stripe_account_id;
    if (!id || !stripeEnabled) {
      ok(res, { connected: false, payoutsEnabled: false, detailsSubmitted: false });
      return;
    }
    ok(res, await refreshPayouts(req.params.channelId, id));
  })
);

// POST /api/billing/channels/:channelId/payouts/connect → { url }
// First time: makes the channel's payout account and opens Stripe's secure
// setup (bank and tax details). Afterwards: opens its Stripe payouts page.
router.post(
  "/channels/:channelId/payouts/connect",
  authenticate,
  ownerOnly,
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    needStripe();
    const channelId = req.params.channelId;
    const { rows } = await query<{ name: string; slug: string; stripe_account_id: string | null }>(
      "SELECT name, slug, stripe_account_id FROM channels WHERE id = $1",
      [channelId]
    );
    const ch = rows[0];
    let accountId = ch.stripe_account_id;
    if (!accountId) {
      const acct = await stripe.accounts.create({
        type: "express",
        country: "US",
        email: req.user!.email,
        business_profile: { name: ch.name, url: `${env.FRONTEND_URL}/live/${ch.slug}` },
        capabilities: { transfers: { requested: true } },
        metadata: { channelId },
      });
      accountId = acct.id;
      await query("UPDATE channels SET stripe_account_id = $2 WHERE id = $1", [channelId, accountId]);
    }
    const state = await refreshPayouts(channelId, accountId);
    const back = (req.body as { from?: string } | undefined)?.from === "setup"
      ? `${env.FRONTEND_URL}/studio/channels/${channelId}/setup?step=payouts`
      : `${env.FRONTEND_URL}/studio/channels/${channelId}?tab=setup`;
    if (state.detailsSubmitted) {
      const login = await stripe.accounts.createLoginLink(accountId);
      ok(res, { url: login.url });
      return;
    }
    const link = await stripe.accountLinks.create({
      account: accountId,
      type: "account_onboarding",
      refresh_url: `${back}&payouts=retry`,
      return_url: `${back}&payouts=done`,
    });
    ok(res, { url: link.url });
  })
);

// GET /api/billing/channels/:channelId/earnings — what the channel is owed and its payouts.
router.get(
  "/channels/:channelId/earnings",
  authenticate,
  anyMember,
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    const [owed] = await owedByChannel(req.params.channelId);
    ok(res, {
      owedCents: owed?.owedCents ?? 0,
      availableCents: owed?.availableCents ?? 0,
      settlingCents: owed?.settlingCents ?? 0,
      hold: owed?.hold ?? null,
      minimumCents: PAYOUT_MIN_CENTS,
      holdDays: PAYOUT_HOLD_DAYS,
      nextPayoutDate: nextPayoutDate(),
      payouts: await payoutHistory(req.params.channelId, 24),
    });
  })
);

// ── white-label interest ────────────────────────────────────────────────────
const whitelabelSchema = z
  .object({
    tier: z.enum(["channel", "embed", "apps"]),
    name: z.string().trim().min(2).max(255),
    email: z.string().trim().email().max(255),
    organization: z.string().trim().max(255).optional(),
    website: z.string().trim().max(500).optional(),
    message: z.string().trim().max(2000).optional(),
  })
  .strict();

// POST /api/billing/whitelabel-requests
router.post(
  "/whitelabel-requests",
  validateBody(whitelabelSchema),
  asyncHandler(async (req, res) => {
    const b = req.body as z.infer<typeof whitelabelSchema>;
    await query(
      `INSERT INTO whitelabel_requests (tier, name, email, organization, website, message)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [b.tier, b.name, b.email.toLowerCase(), b.organization ?? null, b.website ?? null, b.message ?? null]
    );
    ok(res, { received: true }, 201);
  })
);

// ── network team ────────────────────────────────────────────────────────────
const staff = [authenticate, requireRole("channel_manager")];

// GET /api/billing/admin/ad-orders
router.get(
  "/admin/ad-orders",
  ...staff,
  asyncHandler(async (_req, res) => {
    const { rows } = await query(
      `SELECT o.id, o.package, o.show_name, o.impressions, o.amount_cents, o.business_name,
              o.contact_name, o.email, o.phone, o.notes, o.status, o.paid_at, o.created_at,
              o.advertiser_id, o.sponsorship_id, c.name AS channel_name
         FROM ad_orders o LEFT JOIN channels c ON c.id = o.channel_id
        WHERE o.status <> 'pending' OR o.created_at > NOW() - INTERVAL '2 days'
        ORDER BY o.created_at DESC LIMIT 200`
    );
    ok(res, rows);
  })
);

// PATCH /api/billing/admin/ad-orders/:id  { status: "set_up" | "paid" }
router.patch(
  "/admin/ad-orders/:id",
  ...staff,
  validateBody(z.object({ status: z.enum(["set_up", "paid"]) }).strict()),
  asyncHandler(async (req, res) => {
    if (!isUuid(req.params.id)) throw notFound("Order not found");
    const r = await query(
      "UPDATE ad_orders SET status = $2 WHERE id = $1 AND status IN ('paid', 'set_up') RETURNING id",
      [req.params.id, req.body.status]
    );
    if (!r.rowCount) throw notFound("Order not found or not paid");
    ok(res, { updated: true });
  })
);

// The admin billing hub: accounts, invoices, refunds, credits, comps.
router.use("/admin/hub", billingHubRoutes);

// GET /api/billing/admin/payouts — owed per channel, rules, and recent payouts.
router.get(
  "/admin/payouts",
  ...staff,
  asyncHandler(async (_req, res) => {
    ok(res, {
      owed: await owedByChannel(),
      history: await payoutHistory(undefined, 50),
      minimumCents: PAYOUT_MIN_CENTS,
      holdDays: PAYOUT_HOLD_DAYS,
      nextPayoutDate: nextPayoutDate(),
    });
  })
);

// POST /api/billing/admin/payouts/run  { channelId? } — pay now instead of waiting for the 1st.
router.post(
  "/admin/payouts/run",
  ...staff,
  requireRole("super_admin"),
  asyncHandler(async (req: AuthedRequest, res) => {
    needStripe();
    const channelId = req.body?.channelId as string | undefined;
    if (channelId && !isUuid(channelId)) throw notFound("Channel not found");
    const results = channelId
      ? [await payChannel(channelId, { actorId: req.user!.id })]
      : await payAllChannels({ actorId: req.user!.id });
    ok(res, { results });
  })
);

// GET /api/billing/admin/whitelabel-requests
router.get(
  "/admin/whitelabel-requests",
  ...staff,
  asyncHandler(async (_req, res) => {
    const { rows } = await query(
      `SELECT id, tier, name, email, organization, website, message, status, created_at, channel_id, decision_note
         FROM whitelabel_requests ORDER BY created_at DESC LIMIT 200`
    );
    ok(res, rows);
  })
);

// POST /api/billing/admin/whitelabel-requests/:id/approve  { channelName?, slug? }
// Channel applications: makes the channel (hidden until setup and review are
// done) and emails the applicant an invite to run it.
router.post(
  "/admin/whitelabel-requests/:id/approve",
  ...staff,
  requireRole("super_admin"),
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!isUuid(req.params.id)) throw notFound("Application not found");
    const { rows } = await query<{ tier: string; name: string; email: string; organization: string | null; status: string }>(
      "SELECT tier, name, email, organization, status FROM whitelabel_requests WHERE id = $1",
      [req.params.id]
    );
    const r = rows[0];
    if (!r) throw notFound("Application not found");
    if (r.tier !== "channel") throw badRequest("Only channel applications can be approved here", "NOT_CHANNEL");
    if (r.status === "approved") throw badRequest("Already approved", "ALREADY_APPROVED");
    const b = (req.body ?? {}) as { channelName?: string; slug?: string };
    const channelName = (b.channelName ?? r.organization ?? r.name).trim();
    const created = await createChannelWithOwner({
      name: channelName, slug: b.slug, ownerEmail: r.email, actorId: req.user!.id, reviewStatus: "draft",
    });
    await query(
      `UPDATE whitelabel_requests
          SET status = 'approved', channel_id = $2, reviewed_by = $3, reviewed_at = NOW()
        WHERE id = $1`,
      [req.params.id, created.id, req.user!.id]
    );
    ok(res, { channelId: created.id, slug: created.slug, owner: created.change.status }, 201);
  })
);

// POST /api/billing/admin/whitelabel-requests/:id/decline  { note? }
router.post(
  "/admin/whitelabel-requests/:id/decline",
  ...staff,
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!isUuid(req.params.id)) throw notFound("Request not found");
    const note = ((req.body?.note as string) ?? "").trim().slice(0, 1000) || null;
    const { rows } = await query<{ name: string; email: string; tier: string }>(
      `UPDATE whitelabel_requests
          SET status = 'declined', decision_note = $2, reviewed_by = $3, reviewed_at = NOW()
        WHERE id = $1 AND status NOT IN ('approved', 'declined')
        RETURNING name, email, tier`,
      [req.params.id, note, req.user!.id]
    );
    if (!rows[0]) throw notFound("Request not found or already decided");
    if (rows[0].tier === "channel") {
      const m = applicationDeclinedEmail(rows[0].name, note);
      await sendEmail(rows[0].email, m.subject, m.html, m.text);
    }
    ok(res, { declined: true });
  })
);

// PATCH /api/billing/admin/whitelabel-requests/:id  { status }
router.patch(
  "/admin/whitelabel-requests/:id",
  ...staff,
  validateBody(z.object({ status: z.enum(["new", "contacted", "closed"]) }).strict()),
  asyncHandler(async (req, res) => {
    if (!isUuid(req.params.id)) throw notFound("Request not found");
    await query("UPDATE whitelabel_requests SET status = $2 WHERE id = $1", [req.params.id, req.body.status]);
    ok(res, { updated: true });
  })
);

export default router;
