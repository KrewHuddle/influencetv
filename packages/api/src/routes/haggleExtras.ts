import { Router, type Response, type Router as ExpressRouter } from "express";
import { query, transaction } from "../config/database";
import { stripe, stripeEnabled, PLATFORM_FEE } from "../config/stripe";
import { authenticate, optionalAuth } from "../middleware/auth";
import { asyncHandler } from "../utils/asyncHandler";
import { ok } from "../utils/response";
import { badRequest, forbidden, notFound } from "../middleware/errorHandler";
import { isUuid } from "../middleware/channelAccess";
import { sendEmail } from "../config/email";
import { env } from "../config/env";
import { logger } from "../config/logger";
import type { AuthedRequest } from "../types";
import { networkKeepsAll } from "../services/sellerPayouts";

/**
 * Haggle TV: make an offer on Buy It Now items, pre-bid on auctions lined up
 * for a scheduled show, and rate sellers after delivery.
 */
const router: ExpressRouter = Router();
const money = (c: number) => `$${(c / 100).toFixed(2)}`;

async function buyerReady(userId: string, needsAddress: boolean): Promise<"card" | "address" | null> {
  const { rows } = await query<{ c: string | null; pm: string | null; addr: boolean }>(
    "SELECT stripe_customer_id AS c, default_payment_method_id AS pm, shipping_address IS NOT NULL AS addr FROM users WHERE id=$1",
    [userId]
  );
  const u = rows[0];
  if (stripeEnabled && !(u?.c && u?.pm)) return "card";
  if (needsAddress && !u?.addr) return "address";
  return null;
}

async function notify(userId: string, subject: string, text: string, path: string): Promise<void> {
  const { rows } = await query<{ email: string | null }>("SELECT email FROM users WHERE id=$1", [userId]);
  const to = rows[0]?.email;
  if (!to) return;
  const url = `${env.FRONTEND_URL}${path}`;
  await sendEmail(to, subject, `<p>${text.replace(/[<>&]/g, "")}</p><p><a href="${url}">${url}</a></p>`, `${text} ${url}`).catch(() => undefined);
}

// ─────────────────────────────── offers ───────────────────────────────

interface OfferRow {
  id: string;
  product_id: string;
  buyer_id: string;
  seller_id: string;
  amount_cents: number;
  counter_cents: number | null;
  status: string;
  expires_at: Date;
}

// POST /api/shop/products/:productId/offers { amountCents, message? }
router.post(
  "/shop/products/:productId/offers",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!isUuid(req.params.productId)) throw notFound("Product not found");
    const { rows } = await query<{ id: string; seller_id: string; base_price_cents: number; accepts_offers: boolean; status: string; is_digital: boolean; title: string; kind: string }>(
      "SELECT id, seller_id, base_price_cents, accepts_offers, status, is_digital, title, kind FROM products WHERE id=$1",
      [req.params.productId]
    );
    const p = rows[0];
    if (!p || p.status !== "approved") throw notFound("Product not found");
    if (!p.accepts_offers || p.kind === "affiliate") throw badRequest("This seller isn't taking offers on it");
    if (p.seller_id === req.user!.id) throw badRequest("That's your item");
    const amount = Math.round(Number(req.body?.amountCents));
    if (!Number.isFinite(amount) || amount < 100) throw badRequest("Offer at least $1.00");
    if (amount >= p.base_price_cents) throw badRequest(`It's ${money(p.base_price_cents)} — just buy it`);
    const missing = await buyerReady(req.user!.id, !p.is_digital);
    if (missing === "card") {
      ok(res, { requiresPaymentMethod: true }, 402);
      return;
    }
    if (missing === "address") {
      ok(res, { requiresShippingAddress: true }, 428);
      return;
    }
    const open = await query("SELECT 1 FROM product_offers WHERE product_id=$1 AND buyer_id=$2 AND status IN ('pending','countered') AND expires_at > NOW()", [p.id, req.user!.id]);
    if (open.rows.length) throw badRequest("You already have an offer waiting on this item");
    const o = await query<{ id: string }>(
      `INSERT INTO product_offers (product_id, buyer_id, seller_id, amount_cents, message) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [p.id, req.user!.id, p.seller_id, amount, req.body?.message ? String(req.body.message).slice(0, 300) : null]
    );
    await notify(p.seller_id, `New offer: ${money(amount)} for ${p.title}`, `You got an offer of ${money(amount)} for ${p.title}. Accept, counter or decline within 24 hours.`, "/studio/shop/offers");
    ok(res, { offerId: o.rows[0].id }, 201);
  })
);

// PUT /api/shop/products/:productId/accepts-offers { acceptsOffers } — the seller's switch.
router.put(
  "/shop/products/:productId/accepts-offers",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!isUuid(req.params.productId)) throw notFound("Product not found");
    const on = Boolean(req.body?.acceptsOffers);
    const r = await query(
      "UPDATE products SET accepts_offers=$3 WHERE id=$1 AND (seller_id=$2 OR $4) RETURNING id",
      [req.params.productId, req.user!.id, on, req.user!.role === "super_admin"]
    );
    if (!r.rows.length) throw notFound("Product not found");
    ok(res, { acceptsOffers: on });
  })
);

// GET /api/shop/offers — offers I made (as buyer) and got (as seller).
router.get(
  "/shop/offers",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    await query("UPDATE product_offers SET status='expired', updated_at=NOW() WHERE status IN ('pending','countered') AND expires_at < NOW()");
    const sel = `SELECT o.id, o.product_id, o.amount_cents, o.counter_cents, o.status, o.message, o.expires_at, o.created_at, o.order_id,
                        p.title, p.thumbnail_url, p.base_price_cents,
                        COALESCE(b.display_name, b.username) AS buyer_name, COALESCE(s.display_name, s.username) AS seller_name
                   FROM product_offers o JOIN products p ON p.id=o.product_id
                   JOIN users b ON b.id=o.buyer_id JOIN users s ON s.id=o.seller_id`;
    const [received, made] = await Promise.all([
      query(`${sel} WHERE o.seller_id=$1 ORDER BY o.created_at DESC LIMIT 100`, [req.user!.id]),
      query(`${sel} WHERE o.buyer_id=$1 ORDER BY o.created_at DESC LIMIT 100`, [req.user!.id]),
    ]);
    ok(res, { received: received.rows, made: made.rows });
  })
);

async function loadOffer(id: string): Promise<OfferRow> {
  if (!isUuid(id)) throw notFound("Offer not found");
  const { rows } = await query<OfferRow>("SELECT * FROM product_offers WHERE id=$1", [id]);
  if (!rows[0]) throw notFound("Offer not found");
  if (new Date(rows[0].expires_at).getTime() < Date.now() && ["pending", "countered"].includes(rows[0].status)) {
    await query("UPDATE product_offers SET status='expired' WHERE id=$1", [id]);
    throw badRequest("This offer expired");
  }
  return rows[0];
}

/** An accepted offer: charge the buyer's saved card; the order pays the seller after delivery. */
async function chargeOffer(o: OfferRow, priceCents: number): Promise<{ ok: boolean; orderId?: string }> {
  const [u, s, p] = await Promise.all([
    query<{ c: string | null; pm: string | null; addr: unknown }>(
      "SELECT stripe_customer_id AS c, default_payment_method_id AS pm, shipping_address AS addr FROM users WHERE id=$1",
      [o.buyer_id]
    ),
    query<{ acct: string | null }>("SELECT stripe_account_id AS acct FROM users WHERE id=$1", [o.seller_id]),
    query<{ shipping_cents: number | null; is_digital: boolean; requires_shipping: boolean; track_inventory: boolean; inventory_count: number }>(
      "SELECT shipping_cents, is_digital, requires_shipping, track_inventory, inventory_count FROM products WHERE id=$1",
      [o.product_id]
    ),
  ]);
  const buyer = u.rows[0];
  const prod = p.rows[0];
  if (!buyer?.c || !buyer.pm || !prod) return { ok: false };
  const ship = prod.requires_shipping && !prod.is_digital ? prod.shipping_cents ?? 0 : 0;
  const fee = Math.round(priceCents * PLATFORM_FEE.shop);
  // Held for the seller unless the network itself is selling.
  const keepAll = !s.rows[0]?.acct && (await networkKeepsAll(o.seller_id));
  try {
    const pi = await stripe.paymentIntents.create(
      {
        amount: priceCents + ship,
        currency: "usd",
        customer: buyer.c,
        payment_method: buyer.pm,
        off_session: true,
        confirm: true,
        transfer_group: `offer-${o.id}`,
        metadata: { offerId: o.id, networkFeeCents: String(keepAll ? priceCents + ship : fee) },
      },
      { idempotencyKey: `offer-${o.id}` }
    );
    if (pi.status !== "succeeded") return { ok: false };
    const orderId = await transaction(async (c) => {
      const ord = await c.query<{ id: string }>(
        `INSERT INTO orders (buyer_id, seller_id, stripe_payment_intent_id, status, subtotal_cents, platform_fee_cents,
                             seller_payout_cents, shipping_cents, shipping_address, payout_status)
         VALUES ($1,$2,$3,'paid',$4,$5,$6,$7,$8,$9) RETURNING id`,
        [o.buyer_id, o.seller_id, pi.id, priceCents, fee, priceCents - fee + ship, ship,
         buyer.addr ? JSON.stringify(buyer.addr) : null, keepAll ? null : "held"]
      );
      await c.query(
        `INSERT INTO order_items (order_id, product_id, quantity, unit_price_cents, source) VALUES ($1,$2,1,$3,'offer')`,
        [ord.rows[0].id, o.product_id, priceCents]
      );
      await c.query(
        "UPDATE products SET inventory_count = GREATEST(0, inventory_count - 1), sale_count = sale_count + 1 WHERE id=$1 AND track_inventory",
        [o.product_id]
      );
      await c.query(
        `INSERT INTO creator_earnings (creator_id, source, source_id, gross_cents, platform_fee_cents, net_cents)
         VALUES ($1,'shop',$2,$3,$4,$5)`,
        [o.seller_id, ord.rows[0].id, priceCents, fee, priceCents - fee]
      );
      return ord.rows[0].id;
    });
    return { ok: true, orderId };
  } catch (err) {
    logger.warn({ err, offerId: o.id }, "offer charge failed");
    return { ok: false };
  }
}

async function settleAccepted(o: OfferRow, price: number, res: Response) {
  const stock = await query<{ out: boolean }>(
    "SELECT (track_inventory AND inventory_count < 1) AS out FROM products WHERE id=$1",
    [o.product_id]
  );
  if (stock.rows[0]?.out) {
    await query("UPDATE product_offers SET status='declined', updated_at=NOW() WHERE id=$1", [o.id]);
    throw badRequest("It sold out, so the offer was closed");
  }
  // Claim it so a double tap can't charge twice.
  const claim = await query("UPDATE product_offers SET status='accepted', updated_at=NOW() WHERE id=$1 AND status IN ('pending','countered') RETURNING id", [o.id]);
  if (!claim.rows.length) throw badRequest("This offer was already answered");
  let r: { ok: boolean; orderId?: string };
  try {
    r = await chargeOffer(o, price);
  } catch (err) {
    await query("UPDATE product_offers SET status='failed', updated_at=NOW() WHERE id=$1", [o.id]);
    throw err;
  }
  if (!r.ok) {
    await query("UPDATE product_offers SET status='failed', updated_at=NOW() WHERE id=$1", [o.id]);
    await notify(o.buyer_id, "Your offer was accepted, but the card didn't go through", `Your card was declined for ${money(price)}. Update it and make the offer again.`, "/account/payment");
    ok(res, { status: "failed" });
    return;
  }
  await query("UPDATE product_offers SET status='paid', order_id=$2, updated_at=NOW() WHERE id=$1", [o.id, r.orderId]);
  // Other offers on a one-of-a-kind item are closed.
  await query(
    `UPDATE product_offers SET status='declined', updated_at=NOW()
      WHERE product_id=$1 AND id<>$2 AND status IN ('pending','countered')
        AND EXISTS (SELECT 1 FROM products WHERE id=$1 AND track_inventory AND inventory_count < 1)`,
    [o.product_id, o.id]
  );
  await notify(o.buyer_id, `Deal! You bought it for ${money(price)}`, `Your offer was accepted and your card was charged ${money(price)} plus shipping.`, "/account/orders");
  await notify(o.seller_id, `Sold for ${money(price)}`, `The buyer paid ${money(price)}. Ship it from your orders page.`, "/studio/shop/orders");
  ok(res, { status: "paid", orderId: r.orderId });
}

// POST /api/shop/offers/:id/accept — seller accepts the buyer's offer.
router.post(
  "/shop/offers/:id/accept",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    const o = await loadOffer(req.params.id);
    if (o.seller_id !== req.user!.id) throw forbidden("Not your offer");
    if (o.status !== "pending") throw badRequest("This offer was already answered");
    await settleAccepted(o, o.amount_cents, res);
  })
);

// POST /api/shop/offers/:id/accept-counter — buyer takes the seller's counter.
router.post(
  "/shop/offers/:id/accept-counter",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    const o = await loadOffer(req.params.id);
    if (o.buyer_id !== req.user!.id) throw forbidden("Not your offer");
    if (o.status !== "countered" || !o.counter_cents) throw badRequest("There's no counter offer to accept");
    await settleAccepted(o, o.counter_cents, res);
  })
);

// POST /api/shop/offers/:id/counter { amountCents } — seller counters.
router.post(
  "/shop/offers/:id/counter",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    const o = await loadOffer(req.params.id);
    if (o.seller_id !== req.user!.id) throw forbidden("Not your offer");
    if (o.status !== "pending") throw badRequest("This offer was already answered");
    const amount = Math.round(Number(req.body?.amountCents));
    if (!Number.isFinite(amount) || amount <= o.amount_cents) throw badRequest("Counter with more than they offered");
    await query(
      "UPDATE product_offers SET status='countered', counter_cents=$2, expires_at=NOW() + interval '24 hours', updated_at=NOW() WHERE id=$1",
      [o.id, amount]
    );
    await notify(o.buyer_id, `Counter offer: ${money(amount)}`, `The seller countered your offer with ${money(amount)}. Accept it within 24 hours.`, "/account/offers");
    ok(res, { status: "countered" });
  })
);

// POST /api/shop/offers/:id/decline — seller declines, or buyer withdraws / declines the counter.
router.post(
  "/shop/offers/:id/decline",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    const o = await loadOffer(req.params.id);
    if (o.seller_id !== req.user!.id && o.buyer_id !== req.user!.id) throw forbidden("Not your offer");
    if (!["pending", "countered"].includes(o.status)) throw badRequest("This offer was already answered");
    await query("UPDATE product_offers SET status='declined', updated_at=NOW() WHERE id=$1", [o.id]);
    if (req.user!.id === o.seller_id) await notify(o.buyer_id, "Your offer was declined", "The seller declined your offer. You can still buy it at the listed price.", "/account/offers");
    ok(res, { status: "declined" });
  })
);

// ─────────────────────────────── pre-bids ───────────────────────────────

// GET /api/shop/shows/:showId — a show and the auctions lined up for it.
router.get(
  "/shop/shows/:showId",
  optionalAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!isUuid(req.params.showId)) throw notFound("Show not found");
    const s = await query(
      `SELECT l.id, l.title, l.description, l.starts_at, l.status, l.host_id AS seller_id, l.replay_video_id,
              COALESCE(u.display_name, u.username) AS seller_name, c.slug AS channel_slug
         FROM live_shops l JOIN users u ON u.id=l.host_id LEFT JOIN channels c ON c.id=l.channel_id WHERE l.id=$1`,
      [req.params.showId]
    );
    if (!s.rows[0]) throw notFound("Show not found");
    const items = await query(
      `SELECT a.id, a.title, a.starting_bid_cents, a.status, a.final_price_cents, p.thumbnail_url, p.is_digital,
              (SELECT MAX(max_cents) FROM haggle_prebids pb WHERE pb.auction_id=a.id) AS top_prebid,
              (SELECT COUNT(*)::int FROM haggle_prebids pb WHERE pb.auction_id=a.id) AS prebids,
              ${req.user ? "(SELECT max_cents FROM haggle_prebids pb WHERE pb.auction_id=a.id AND pb.user_id=$2)" : "NULL"} AS my_prebid
         FROM haggle_auctions a JOIN products p ON p.id=a.product_id
        WHERE a.live_shop_id=$1 ORDER BY a.created_at`,
      req.user ? [req.params.showId, req.user.id] : [req.params.showId]
    );
    // Pre-bids are shown as the opening bid they'd make, not the secret max.
    ok(res, {
      show: s.rows[0],
      items: items.rows.map((r: Record<string, unknown>) => ({ ...r, top_prebid: r.prebids ? r.starting_bid_cents : null })),
    });
  })
);

// POST /api/haggle/auctions/:id/prebid { maxCents } — before the show: the most you'll pay.
router.post(
  "/haggle/auctions/:id/prebid",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!isUuid(req.params.id)) throw notFound("Auction not found");
    const { rows } = await query<{ status: string; seller_id: string; starting_bid_cents: number; is_digital: boolean }>(
      `SELECT a.status, a.seller_id, a.starting_bid_cents, p.is_digital FROM haggle_auctions a JOIN products p ON p.id=a.product_id WHERE a.id=$1`,
      [req.params.id]
    );
    const a = rows[0];
    if (!a) throw notFound("Auction not found");
    if (a.status !== "scheduled") throw badRequest("Pre-bids close when the auction starts");
    if (a.seller_id === req.user!.id) throw badRequest("That's your item");
    const max = Math.round(Number(req.body?.maxCents));
    if (!Number.isFinite(max) || max < a.starting_bid_cents) throw badRequest(`Pre-bid at least ${money(a.starting_bid_cents)}`);
    const missing = await buyerReady(req.user!.id, !a.is_digital);
    if (missing === "card") {
      ok(res, { requiresPaymentMethod: true }, 402);
      return;
    }
    if (missing === "address") {
      ok(res, { requiresShippingAddress: true }, 428);
      return;
    }
    await query(
      `INSERT INTO haggle_prebids (auction_id, user_id, max_cents) VALUES ($1,$2,$3)
       ON CONFLICT (auction_id, user_id) DO UPDATE SET max_cents=EXCLUDED.max_cents, created_at=NOW()`,
      [req.params.id, req.user!.id, max]
    );
    ok(res, { prebid: max });
  })
);

// DELETE /api/haggle/auctions/:id/prebid
router.delete(
  "/haggle/auctions/:id/prebid",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    await query(
      "DELETE FROM haggle_prebids WHERE auction_id=$1 AND user_id=$2 AND EXISTS (SELECT 1 FROM haggle_auctions WHERE id=$1 AND status='scheduled')",
      [req.params.id, req.user!.id]
    );
    ok(res, { removed: true });
  })
);

// ─────────────────────────────── ratings ───────────────────────────────

// POST /api/shop/orders/:orderId/rating { stars, comment? } — buyer, once it has shipped.
router.post(
  "/shop/orders/:orderId/rating",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!isUuid(req.params.orderId)) throw notFound("Order not found");
    const { rows } = await query<{ buyer_id: string; seller_id: string; status: string }>(
      "SELECT buyer_id, seller_id, status FROM orders WHERE id=$1",
      [req.params.orderId]
    );
    const o = rows[0];
    if (!o) throw notFound("Order not found");
    if (o.buyer_id !== req.user!.id) throw forbidden("Not your order");
    if (!["shipped", "delivered", "refunded"].includes(o.status)) throw badRequest("You can rate it once it has shipped");
    const stars = Math.round(Number(req.body?.stars));
    if (!(stars >= 1 && stars <= 5)) throw badRequest("Pick 1 to 5 stars");
    const comment = req.body?.comment ? String(req.body.comment).trim().slice(0, 500) : null;
    await query(
      `INSERT INTO seller_ratings (order_id, seller_id, buyer_id, stars, comment) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (order_id) DO UPDATE SET stars=EXCLUDED.stars, comment=EXCLUDED.comment, created_at=NOW()`,
      [req.params.orderId, o.seller_id, req.user!.id, stars, comment]
    );
    ok(res, { stars });
  })
);

// GET /api/shop/sellers/:sellerId/ratings — average, count and recent reviews.
router.get(
  "/shop/sellers/:sellerId/ratings",
  asyncHandler(async (req, res) => {
    if (!isUuid(req.params.sellerId)) throw notFound("Seller not found");
    const [sum, recent] = await Promise.all([
      query<{ avg: string | null; n: number }>(
        "SELECT ROUND(AVG(stars)::numeric, 1)::text AS avg, COUNT(*)::int AS n FROM seller_ratings WHERE seller_id=$1",
        [req.params.sellerId]
      ),
      query(
        `SELECT r.stars, r.comment, r.created_at, COALESCE(u.display_name, u.username) AS buyer_name
           FROM seller_ratings r JOIN users u ON u.id=r.buyer_id
          WHERE r.seller_id=$1 AND r.comment IS NOT NULL ORDER BY r.created_at DESC LIMIT 10`,
        [req.params.sellerId]
      ),
    ]);
    ok(res, { average: sum.rows[0]?.avg ? Number(sum.rows[0].avg) : null, count: sum.rows[0]?.n ?? 0, reviews: recent.rows });
  })
);

export default router;
