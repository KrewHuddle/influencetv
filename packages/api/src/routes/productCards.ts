/**
 * Product cards over shows, and sellers paying to promote products into them.
 *
 *   GET  /api/videos/:videoId/moments            when cards appear in a video (public)
 *   POST /api/product-cards/view | /click        a viewer saw / tapped a card (public)
 *   GET  /api/product-promotions/pricing         rates (public)
 *   GET  /api/product-promotions/mine            a seller's promotions
 *   POST /api/product-promotions                 promote a product → card checkout
 *   POST /api/product-promotions/:id/add-funds   buy more views
 *   POST /api/product-promotions/:id/pause|resume
 *   PUT  /api/shows/:showId/product-cards        { off } creator turns automatic cards off
 *   PUT  /api/videos/:videoId/product-cards      { off } same, for a standalone video
 */
import { Router, type Router as ExpressRouter } from "express";
import { z } from "zod";
import { query } from "../config/database";
import { stripeEnabled, createCheckout } from "../config/stripe";
import { env } from "../config/env";
import { sendEmail } from "../config/email";
import {
  PRODUCT_CARD_CPM_CENTS,
  PRODUCT_CARD_MAX_CENTS,
  PRODUCT_CARD_MIN_CENTS,
  type ProductCardTarget,
} from "../config/pricing";
import { authenticate, optionalAuth } from "../middleware/auth";
import { getChannelAccess, isUuid } from "../middleware/channelAccess";
import { badRequest, forbidden, notFound } from "../middleware/errorHandler";
import { asyncHandler } from "../utils/asyncHandler";
import { ok } from "../utils/response";
import { validateBody } from "../utils/validate";
import { CARD_SECONDS, momentsFor, recordCardClick, recordCardView } from "../services/productCards";
import type { AuthedRequest } from "../types";

const router: ExpressRouter = Router();

// ── what viewers see ─────────────────────────────────────────────────────────

router.get(
  "/videos/:videoId/moments",
  asyncHandler(async (req, res) => {
    if (!isUuid(req.params.videoId)) throw notFound("Video not found");
    res.set("Cache-Control", "no-store");
    ok(res, { cardSeconds: CARD_SECONDS, moments: await momentsFor(req.params.videoId) });
  })
);

const viewSchema = z.object({
  productId: z.string().uuid(),
  promotionId: z.string().uuid().nullable().optional(),
  videoId: z.string().uuid().nullable().optional(),
  channelId: z.string().uuid().nullable().optional(),
  context: z.enum(["vod", "linear"]),
  platform: z.string().max(20).optional(),
  anonId: z.string().max(64).optional(),
});

router.post(
  "/product-cards/view",
  optionalAuth,
  validateBody(viewSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    const b = req.body as z.infer<typeof viewSchema>;
    const viewer = req.user?.id ?? b.anonId ?? req.ip ?? "anon";
    const r = await recordCardView({
      productId: b.productId,
      promotionId: b.promotionId ?? null,
      videoId: b.videoId ?? null,
      channelId: b.context === "linear" ? b.channelId ?? null : null,
      context: b.context,
      platform: b.platform ?? null,
      viewer,
    });
    ok(res, r);
  })
);

router.post(
  "/product-cards/click",
  validateBody(z.object({ productId: z.string().uuid(), promotionId: z.string().uuid().nullable().optional() }).passthrough()),
  asyncHandler(async (req, res) => {
    const b = req.body as { productId: string; promotionId?: string | null };
    await recordCardClick(b.productId, b.promotionId ?? null);
    ok(res, { ok: true });
  })
);

// ── sellers promoting products ───────────────────────────────────────────────

router.get("/product-promotions/pricing", (_req, res) => {
  ok(res, { cpmCents: PRODUCT_CARD_CPM_CENTS, minCents: PRODUCT_CARD_MIN_CENTS, maxCents: PRODUCT_CARD_MAX_CENTS });
});

router.get(
  "/product-promotions/mine",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    const { rows } = await query(
      `SELECT pp.id, pp.name, pp.target, pp.status, pp.cpm_cents, pp.paid_cents, pp.refunded_cents,
              (pp.spent_millicents / 1000)::int AS spent_cents, pp.views, pp.clicks, pp.created_at,
              p.id AS product_id, p.title AS product_title, p.thumbnail_url,
              c.name AS channel_name, s.title AS show_title
         FROM product_promotions pp
         JOIN products p ON p.id = pp.product_id
         LEFT JOIN channels c ON c.id = pp.channel_id
         LEFT JOIN shows s ON s.id = pp.show_id
        WHERE pp.seller_id = $1 AND pp.status <> 'awaiting_payment'
        ORDER BY pp.created_at DESC`,
      [req.user!.id]
    );
    ok(res, { promotions: rows });
  })
);

async function promotionCheckout(promotionId: string, name: string, amountCents: number, email: string): Promise<string> {
  const { rows } = await query<{ id: string }>(
    "INSERT INTO product_promotion_payments (promotion_id, amount_cents) VALUES ($1,$2) RETURNING id",
    [promotionId, amountCents]
  );
  const meta = { kind: "product_promotion_payment", paymentId: rows[0].id, promotionId };
  const description = `Influence TV promoted product: ${name}`.slice(0, 200);
  const session = await createCheckout({
    mode: "payment",
    customer_email: email,
    payment_method_types: ["card"],
    line_items: [{ quantity: 1, price_data: { currency: "usd", unit_amount: amountCents, product_data: { name: description } } }],
    success_url: `${env.FRONTEND_URL}/studio/shop/promote?paid=${promotionId}`,
    cancel_url: `${env.FRONTEND_URL}/studio/shop/promote?cancelled=${promotionId}`,
    metadata: meta,
    payment_intent_data: { metadata: meta, description },
  });
  await query("UPDATE product_promotion_payments SET stripe_checkout_session_id = $1 WHERE id = $2", [session.id, rows[0].id]);
  return session.url!;
}

const createSchema = z.object({
  productId: z.string().uuid(),
  target: z.enum(["network", "channel", "show"]),
  channelId: z.string().uuid().optional(),
  showId: z.string().uuid().optional(),
  amountCents: z.number().int().min(PRODUCT_CARD_MIN_CENTS).max(PRODUCT_CARD_MAX_CENTS),
}).strict();

router.post(
  "/product-promotions",
  authenticate,
  validateBody(createSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!stripeEnabled) throw badRequest("Payments are not set up yet", "STRIPE_DISABLED");
    const b = req.body as z.infer<typeof createSchema>;
    const prod = await query<{ seller_id: string; status: string; title: string }>(
      "SELECT seller_id, status, title FROM products WHERE id = $1",
      [b.productId]
    );
    const p = prod.rows[0];
    if (!p) throw notFound("Product not found");
    if (p.seller_id !== req.user!.id && req.user!.role !== "super_admin") throw forbidden("Promote your own products");
    if (p.status !== "approved") throw badRequest("The product needs to be approved first", "NOT_APPROVED");

    let channelId: string | null = null;
    let showId: string | null = null;
    if (b.target === "channel") {
      if (!b.channelId) throw badRequest("Choose a channel", "NO_CHANNEL");
      const ch = await query("SELECT 1 FROM channels WHERE id = $1 AND suspended_at IS NULL", [b.channelId]);
      if (!ch.rowCount) throw notFound("Channel not found");
      channelId = b.channelId;
    } else if (b.target === "show") {
      if (!b.showId) throw badRequest("Choose a show", "NO_SHOW");
      const sh = await query<{ channel_id: string }>("SELECT channel_id FROM shows WHERE id = $1 AND status = 'published'", [b.showId]);
      if (!sh.rowCount) throw notFound("Show not found");
      showId = b.showId;
      channelId = sh.rows[0].channel_id;
    }
    const cpm = PRODUCT_CARD_CPM_CENTS[b.target as ProductCardTarget];
    const name = p.title.slice(0, 200);
    const { rows } = await query<{ id: string }>(
      `INSERT INTO product_promotions (seller_id, product_id, name, target, channel_id, show_id, cpm_cents)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [p.seller_id, b.productId, name, b.target, channelId, showId, cpm]
    );
    const email = (await query<{ email: string }>("SELECT email FROM users WHERE id = $1", [req.user!.id])).rows[0].email;
    const checkoutUrl = await promotionCheckout(rows[0].id, name, b.amountCents, email);
    ok(res, { promotionId: rows[0].id, checkoutUrl, views: Math.floor((b.amountCents * 1000) / cpm) }, 201);
  })
);

async function ownPromotion(req: AuthedRequest) {
  const { rows } = await query<{ id: string; name: string; status: string; seller_id: string }>(
    "SELECT id, name, status, seller_id FROM product_promotions WHERE id = $1",
    [req.params.id]
  );
  const p = rows[0];
  if (!p || (p.seller_id !== req.user!.id && req.user!.role !== "super_admin")) throw notFound("Promotion not found");
  return p;
}

router.post(
  "/product-promotions/:id/add-funds",
  authenticate,
  validateBody(z.object({ amountCents: z.number().int().min(PRODUCT_CARD_MIN_CENTS).max(PRODUCT_CARD_MAX_CENTS) }).strict()),
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!stripeEnabled) throw badRequest("Payments are not set up yet", "STRIPE_DISABLED");
    const p = await ownPromotion(req);
    const email = (await query<{ email: string }>("SELECT email FROM users WHERE id = $1", [req.user!.id])).rows[0].email;
    ok(res, { checkoutUrl: await promotionCheckout(p.id, p.name, (req.body as { amountCents: number }).amountCents, email) });
  })
);

for (const action of ["pause", "resume"] as const) {
  router.post(
    `/product-promotions/:id/${action}`,
    authenticate,
    asyncHandler(async (req: AuthedRequest, res) => {
      const p = await ownPromotion(req);
      const from = action === "pause" ? "active" : "paused";
      const to = action === "pause" ? "paused" : "active";
      if (p.status !== from) throw badRequest(action === "pause" ? "It isn't running" : "It isn't paused", "BAD_STATE");
      await query("UPDATE product_promotions SET status = $2, updated_at = NOW() WHERE id = $1", [p.id, to]);
      ok(res, { status: to });
    })
  );
}

/** Stripe checkout paid: add the money and switch the promotion on. */
export async function completePromotionPayment(paymentId: string, paymentIntentId: string | null): Promise<void> {
  const { rows } = await query<{ promotion_id: string; amount_cents: number }>(
    `UPDATE product_promotion_payments SET status = 'paid', paid_at = NOW(), stripe_payment_intent_id = $2
      WHERE id = $1 AND status = 'pending' RETURNING promotion_id, amount_cents`,
    [paymentId, paymentIntentId]
  );
  const pay = rows[0];
  if (!pay) return;
  const up = await query<{ name: string; seller_id: string }>(
    `UPDATE product_promotions
        SET paid_cents = paid_cents + $2, updated_at = NOW(),
            status = CASE WHEN status IN ('awaiting_payment', 'ended') THEN 'active' ELSE status END
      WHERE id = $1 RETURNING name, seller_id`,
    [pay.promotion_id, pay.amount_cents]
  );
  const p = up.rows[0];
  if (!p) return;
  const u = await query<{ email: string }>("SELECT email FROM users WHERE id = $1", [p.seller_id]);
  const link = `${env.FRONTEND_URL}/studio/shop/promote`;
  if (u.rows[0]?.email) {
    const html = `<p>Your promotion for <strong>${p.name.replace(/[&<>"]/g, "")}</strong> is live. It now shows in product cards across Influence TV.</p><p><a href="${link}">See how it's doing</a></p>`;
    await sendEmail(u.rows[0].email, "Your product promotion is live", html, html.replace(/<[^>]+>/g, " ")).catch(() => undefined);
  }
}

// ── creators turning automatic cards off ─────────────────────────────────────

const offSchema = z.object({ off: z.boolean() }).strict();

router.put(
  "/shows/:showId/product-cards",
  authenticate,
  validateBody(offSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!isUuid(req.params.showId)) throw notFound("Show not found");
    const s = await query<{ channel_id: string }>("SELECT channel_id FROM shows WHERE id = $1", [req.params.showId]);
    if (!s.rows[0]) throw notFound("Show not found");
    if (!(await getChannelAccess(req.user!, s.rows[0].channel_id))) throw forbidden("You don't manage this show");
    const off = (req.body as { off: boolean }).off;
    await query("UPDATE shows SET product_cards_off = $2 WHERE id = $1", [req.params.showId, off]);
    ok(res, { off });
  })
);

router.put(
  "/videos/:videoId/product-cards",
  authenticate,
  validateBody(offSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!isUuid(req.params.videoId)) throw notFound("Video not found");
    const v = await query<{ channel_id: string | null; creator_id: string }>(
      "SELECT channel_id, creator_id FROM videos WHERE id = $1",
      [req.params.videoId]
    );
    const row = v.rows[0];
    if (!row) throw notFound("Video not found");
    const allowed = row.creator_id === req.user!.id || (row.channel_id && (await getChannelAccess(req.user!, row.channel_id)));
    if (!allowed && req.user!.role !== "super_admin") throw forbidden("You don't manage this video");
    const off = (req.body as { off: boolean }).off;
    await query("UPDATE videos SET product_cards_off = $2 WHERE id = $1", [req.params.videoId, off]);
    ok(res, { off });
  })
);

// GET /api/product-cards/my-videos — videos you can set product moments on:
// your uploads and your channels' videos (staff: the whole library).
router.get(
  "/product-cards/my-videos",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    const staff = ["super_admin", "moderator", "channel_manager"].includes(req.user!.role);
    const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 100) : "";
    const { rows } = await query(
      `SELECT v.id, v.title, v.thumbnail_url, v.hls_url, v.duration_seconds, v.product_cards_off AS video_off,
              s.id AS show_id, s.title AS show_title, COALESCE(s.product_cards_off, FALSE) AS show_off,
              c.name AS channel_name,
              (SELECT COUNT(*)::int FROM video_products vp WHERE vp.video_id = v.id) AS moments
         FROM videos v
         LEFT JOIN shows s ON s.id = v.show_id
         LEFT JOIN channels c ON c.id = v.channel_id
        WHERE v.status = 'ready' AND v.hls_url IS NOT NULL
          AND ($1::boolean OR v.creator_id = $2
               OR v.channel_id IN (SELECT channel_id FROM channel_members WHERE user_id = $2))
          AND ($3 = '' OR v.title ILIKE '%' || $3 || '%')
        ORDER BY v.created_at DESC LIMIT 60`,
      [staff, req.user!.id, q]
    );
    ok(res, { videos: rows });
  })
);

export default router;
