import { Router, type Router as ExpressRouter } from "express";
import { z } from "zod";
import { query } from "../config/database";
import { env } from "../config/env";
import { createCheckout, stripe, stripeEnabled } from "../config/stripe";
import { WHITELABEL } from "../config/pricing";
import { authenticate } from "../middleware/auth";
import { requireRole } from "../middleware/requireRole";
import { isUuid, requireChannelAccess, type ChannelScopedRequest } from "../middleware/channelAccess";
import { badRequest, notFound } from "../middleware/errorHandler";
import { asyncHandler } from "../utils/asyncHandler";
import { ok } from "../utils/response";
import { validateBody } from "../utils/validate";
import { priceIdFor } from "../services/stripeCatalog";
import { channelPortalConfig } from "../services/stripePortal";
import {
  APP_PLATFORMS,
  APP_STATUSES,
  EMBED_LIVE,
  liveEmbed,
  normalizeDomain,
  notifyAppStatus,
} from "../services/whitelabel";
import type { AuthedRequest } from "../types";

// /api/whitelabel — Embed and Branded apps for a channel.

const router: ExpressRouter = Router();

const needStripe = () => {
  if (!stripeEnabled) throw badRequest("Payments are not set up yet", "STRIPE_DISABLED");
};

/** The channel's Stripe customer, made the first time it buys something. */
async function customerFor(channelId: string, email: string): Promise<string> {
  const { rows } = await query<{ name: string; stripe_customer_id: string | null }>(
    "SELECT name, stripe_customer_id FROM channels WHERE id = $1",
    [channelId]
  );
  if (rows[0].stripe_customer_id) return rows[0].stripe_customer_id;
  const c = await stripe.customers.create({ name: rows[0].name, email, metadata: { channelId } });
  await query("UPDATE channels SET stripe_customer_id = COALESCE(stripe_customer_id, $2) WHERE id = $1", [channelId, c.id]);
  return c.id;
}

const studioUrl = (channelId: string) => `${env.FRONTEND_URL}/studio/channels/${channelId}?tab=whitelabel`;

// ── for viewers and the embed page ──────────────────────────────────────────

// GET /api/whitelabel/embed/:slug — the channel shown in the embed (404 unless Embed is on).
router.get(
  "/embed/:slug",
  asyncHandler(async (req, res) => {
    const e = await liveEmbed(req.params.slug);
    if (!e) throw notFound("This embed isn't available");
    ok(res, {
      channel: { id: e.id, name: e.name, slug: e.slug, mode: e.mode, description: e.description, artwork_url: e.artwork_url, banner_url: e.banner_url, hls_output_url: e.hls_output_url },
    });
  })
);

// GET /api/whitelabel/embed/:slug/frame — which websites may show it (read by the web server).
router.get(
  "/embed/:slug/frame",
  asyncHandler(async (req, res) => {
    const e = await liveEmbed(req.params.slug);
    res.setHeader("Cache-Control", "public, max-age=60");
    ok(res, { domains: e ? e.allowed_domains : [] });
  })
);

// ── the channel's owner ─────────────────────────────────────────────────────

const channel: ExpressRouter = Router({ mergeParams: true });
channel.use(authenticate);
const anyMember = requireChannelAccess({ allowSuspended: true });
const ownerOnly = requireChannelAccess({ ownerOnly: true, allowSuspended: true });

// GET /api/whitelabel/channels/:channelId — Embed state and app orders.
channel.get(
  "/",
  anyMember,
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    const id = req.params.channelId;
    const [embed, orders, ch] = await Promise.all([
      query<{ status: string | null; allowed_domains: string[] }>(
        "SELECT status, allowed_domains FROM channel_embeds WHERE channel_id = $1",
        [id]
      ),
      query(
        `SELECT id, app_name, platforms, notes, status, status_note, subscription_status, paid_at, created_at
           FROM branded_app_orders WHERE channel_id = $1 AND status <> 'awaiting_payment'
           ORDER BY created_at DESC`,
        [id]
      ),
      query<{ slug: string; review_status: string }>("SELECT slug, review_status FROM channels WHERE id = $1", [id]),
    ]);
    const e = embed.rows[0];
    ok(res, {
      embed: {
        status: e?.status ?? null,
        active: Boolean(e?.status && EMBED_LIVE.has(e.status)),
        domains: e?.allowed_domains ?? [],
        url: `${env.FRONTEND_URL}/embed/${ch.rows[0].slug}`,
        channelApproved: ch.rows[0].review_status === "approved",
      },
      appOrders: orders.rows,
      prices: {
        embedMonthlyCents: WHITELABEL.embed.monthlyCents,
        appsMonthlyCents: WHITELABEL.apps.monthlyCents,
        appsSetupCents: WHITELABEL.apps.setupCents,
      },
      access: req.channelAccess,
    });
  })
);

// POST /api/whitelabel/channels/:channelId/embed/checkout → { url }
// Not subscribed: Stripe checkout. Subscribed: the billing page to change or cancel.
channel.post(
  "/embed/checkout",
  ownerOnly,
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    needStripe();
    const id = req.params.channelId;
    const customer = await customerFor(id, req.user!.email);
    const cur = await query<{ status: string | null }>("SELECT status FROM channel_embeds WHERE channel_id = $1", [id]);
    if (cur.rows[0]?.status && EMBED_LIVE.has(cur.rows[0].status)) {
      const portal = await stripe.billingPortal.sessions.create({ customer, configuration: await channelPortalConfig(), return_url: studioUrl(id) });
      ok(res, { url: portal.url });
      return;
    }
    const meta = { kind: "channel_embed", channelId: id };
    const session = await createCheckout({
      mode: "subscription",
      customer,
      line_items: [{ price: await priceIdFor(WHITELABEL.embed.lookupKey), quantity: 1 }],
      allow_promotion_codes: true,
      success_url: `${studioUrl(id)}&embed=on`,
      cancel_url: studioUrl(id),
      metadata: meta,
      subscription_data: { metadata: meta },
    });
    ok(res, { url: session.url });
  })
);

// PUT /api/whitelabel/channels/:channelId/embed/domains { domains: string[] }
channel.put(
  "/embed/domains",
  ownerOnly,
  validateBody(z.object({ domains: z.array(z.string().max(300)).max(20) }).strict()),
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    const bad: string[] = [];
    const domains = [...new Set((req.body.domains as string[]).map((d) => {
      const n = normalizeDomain(d);
      if (!n && d.trim()) bad.push(d.trim());
      return n;
    }).filter((d): d is string => !!d))];
    if (bad.length) throw badRequest(`Not a website address: ${bad.slice(0, 3).join(", ")}`, "BAD_DOMAIN");
    if (domains.some((d) => d === "influencetvnetwork.com" || d.endsWith(".influencetvnetwork.com"))) {
      throw badRequest("List your own website, not Influence TV", "BAD_DOMAIN");
    }
    await query(
      `INSERT INTO channel_embeds (channel_id, allowed_domains) VALUES ($1, $2)
       ON CONFLICT (channel_id) DO UPDATE SET allowed_domains = EXCLUDED.allowed_domains, updated_at = NOW()`,
      [req.params.channelId, domains]
    );
    ok(res, { domains });
  })
);

// POST /api/whitelabel/channels/:channelId/apps/checkout { appName, platforms, notes? } → { url }
channel.post(
  "/apps/checkout",
  ownerOnly,
  validateBody(
    z.object({
      appName: z.string().trim().min(2).max(100),
      platforms: z.array(z.enum(APP_PLATFORMS)).min(1).max(4),
      notes: z.string().trim().max(2000).optional(),
    }).strict()
  ),
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    needStripe();
    const id = req.params.channelId;
    const b = req.body as { appName: string; platforms: string[]; notes?: string };
    const customer = await customerFor(id, req.user!.email);
    const { rows } = await query<{ id: string }>(
      `INSERT INTO branded_app_orders (channel_id, app_name, platforms, notes, created_by)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [id, b.appName, [...new Set(b.platforms)], b.notes || null, req.user!.id]
    );
    const orderId = rows[0].id;
    const meta = { kind: "branded_apps", channelId: id, orderId };
    const session = await createCheckout({
      mode: "subscription",
      customer,
      line_items: [
        { price: await priceIdFor(WHITELABEL.apps.lookupKey), quantity: 1 },
        // The one-time setup fee, charged with the first month.
        { price: await priceIdFor(WHITELABEL.apps.setupLookupKey), quantity: 1 },
      ],
      allow_promotion_codes: true,
      success_url: `${studioUrl(id)}&apps=ordered`,
      cancel_url: studioUrl(id),
      metadata: meta,
      subscription_data: { metadata: meta },
    });
    await query("UPDATE branded_app_orders SET stripe_checkout_session_id = $2 WHERE id = $1", [orderId, session.id]);
    ok(res, { url: session.url });
  })
);

router.use("/channels/:channelId", channel);

// ── network team ────────────────────────────────────────────────────────────
const staff = [authenticate, requireRole("channel_manager")];

// GET /api/whitelabel/admin — every Embed and every app order.
router.get(
  "/admin",
  ...staff,
  asyncHandler(async (_req, res) => {
    const [embeds, orders] = await Promise.all([
      query(
        `SELECT e.channel_id, c.name AS channel_name, c.slug, e.status, e.allowed_domains, e.updated_at
           FROM channel_embeds e JOIN channels c ON c.id = e.channel_id
          WHERE e.status IS NOT NULL ORDER BY e.updated_at DESC`
      ),
      query(
        `SELECT o.id, o.channel_id, c.name AS channel_name, o.app_name, o.platforms, o.notes, o.status, o.status_note,
                o.subscription_status, o.paid_at, o.created_at,
                (SELECT string_agg(u.email, ', ') FROM channel_members m JOIN users u ON u.id = m.user_id
                  WHERE m.channel_id = o.channel_id AND m.role = 'owner') AS owner_emails
           FROM branded_app_orders o JOIN channels c ON c.id = o.channel_id
          WHERE o.status <> 'awaiting_payment' ORDER BY o.created_at DESC`
      ),
    ]);
    ok(res, { embeds: embeds.rows, appOrders: orders.rows });
  })
);

// PATCH /api/whitelabel/admin/apps/:id { status, statusNote? } — the team emails the customer.
router.patch(
  "/admin/apps/:id",
  ...staff,
  validateBody(z.object({ status: z.enum(APP_STATUSES), statusNote: z.string().trim().max(2000).nullable().optional() }).strict()),
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!isUuid(req.params.id)) throw notFound("Order not found");
    const r = await query(
      `UPDATE branded_app_orders
          SET status = $2, status_note = CASE WHEN $3 THEN $4 ELSE status_note END, updated_at = NOW()
        WHERE id = $1 AND status <> 'awaiting_payment'`,
      [req.params.id, req.body.status, req.body.statusNote !== undefined, req.body.statusNote ?? null]
    );
    if (!r.rowCount) throw notFound("Order not found");
    await notifyAppStatus(req.params.id).catch(() => undefined);
    ok(res, { updated: true });
  })
);

export default router;
