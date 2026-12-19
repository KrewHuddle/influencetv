import { Router, type Router as ExpressRouter } from "express";
import { query, transaction } from "../config/database";
import { stripe, PLATFORM_FEE, REFERRAL_PART_OF_FEE } from "../config/stripe";
import { authenticate } from "../middleware/auth";
import { requireRole } from "../middleware/requireRole";
import { asyncHandler } from "../utils/asyncHandler";
import { ok } from "../utils/response";
import { badRequest, forbidden, notFound } from "../middleware/errorHandler";
import { parsePagination, paginate } from "../utils/pagination";
import { sendEmail } from "../config/email";
import { env } from "../config/env";
import QRCode from "qrcode";
import { isRemoteImageNSFW } from "../services/moderation";
import { isLiveSelling, quoteShowShipping, SHOW_SHIPPING_MODES, type ShowShippingMode } from "../services/showShipping";
import { redisClient } from "../config/redis";
import { networkKeepsAll, refundOrderPayment, releasePayout, sellerPayoutsReady, sellerShare } from "../services/sellerPayouts";
import { buyLabel, labelRates, shippoEnabled, type Parcel } from "../services/shippo";
import { addressSchema } from "./shippingAddress";
import { feeRateOf } from "../services/bookFees";
import { validateBody } from "../utils/validate";
import { logger } from "../config/logger";
import type { AuthedRequest } from "../types";

/** Flat shipping per item, in cents: whole, 0 to $500, or null when not given. */
const shipCentsOf = (v: unknown): number | null => {
  const n = Number(v);
  return v == null || !Number.isFinite(n) ? null : Math.min(50000, Math.max(0, Math.round(n)));
};

const router: ExpressRouter = Router();

interface CartItem {
  productId: string;
  variantId?: string;
  quantity: number;
}

const sellerRoles = requireRole("seller", "creator", "super_admin");

const isHttpsUrl = (u: string): boolean => {
  try {
    return new URL(u).protocol === "https:";
  } catch {
    return false;
  }
};
/** A paused shop can't list or change products. */
async function assertCanSell(userId: string): Promise<void> {
  const { rows } = await query<{ seller_status: string }>("SELECT seller_status FROM users WHERE id = $1", [userId]);
  if (rows[0]?.seller_status === "suspended") throw forbidden("Your shop is paused");
}
const isUuidish = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);

// ─────────────────────── product management ───────────────────────

// POST /api/shop/products
router.post(
  "/products",
  authenticate,
  sellerRoles,
  asyncHandler(async (req: AuthedRequest, res) => {
    const b = req.body as {
      title: string; description?: string; category?: string; isDigital?: boolean;
      basePriceCents: number; compareAtPriceCents?: number; inventoryCount?: number;
      trackInventory?: boolean; imageUrls?: string[]; tags?: string[];
      weightGrams?: number; requiresShipping?: boolean;
      variants?: Array<{ name: string; sku?: string; priceCents?: number; inventoryCount?: number; option1Name?: string; option1Value?: string }>;
      affiliateUrl?: string; affiliateNetwork?: string; shippingCents?: number;
    };
    await assertCanSell(req.user!.id);
    // Affiliate products are bought at the retailer through a tracked link.
    const affiliateUrl = typeof b.affiliateUrl === "string" && b.affiliateUrl.trim() ? b.affiliateUrl.trim() : null;
    if (affiliateUrl && !isHttpsUrl(affiliateUrl)) throw badRequest("Affiliate link must be an https:// link");
    if (!b.title || (!affiliateUrl && (!b.basePriceCents || b.basePriceCents <= 0))) {
      throw badRequest("title and basePriceCents required");
    }
    if (!b.imageUrls || b.imageUrls.length === 0) {
      throw badRequest("At least one image required");
    }
    const imageUrls = b.imageUrls;
    // NSFW moderation (nsfwjs, services/moderation.ts): scan the submitted
    // images (first 5). Any flagged → auto-reject; otherwise the product stays
    // 'pending' for manual review. Unscannable images (disallowed host, bad
    // format, fetch error) don't block — they fall through to manual review.
    let moderationStatus: "pending" | "rejected" = "pending";
    let rejectionReason: string | null = null;
    for (const url of imageUrls.slice(0, 5)) {
      try {
        if (await isRemoteImageNSFW(url)) {
          moderationStatus = "rejected";
          rejectionReason = "content-policy: image flagged NSFW";
          break;
        }
      } catch {
        /* unscannable — leave for manual review */
      }
    }

    const productId = await transaction(async (c) => {
      const p = await c.query<{ id: string }>(
        `INSERT INTO products
           (seller_id, title, description, category, is_digital, base_price_cents,
            compare_at_price_cents, inventory_count, track_inventory, thumbnail_url,
            image_urls, tags, weight_grams, requires_shipping, status, rejection_reason,
            kind, affiliate_url, affiliate_network, shipping_cents)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20) RETURNING id`,
        [
          req.user!.id, b.title, b.description ?? null, b.category ?? null,
          b.isDigital ?? false, Math.max(0, Math.round(b.basePriceCents ?? 0)), b.compareAtPriceCents ?? null,
          affiliateUrl ? 0 : b.inventoryCount ?? 0, affiliateUrl ? false : b.trackInventory ?? true, imageUrls[0],
          imageUrls, b.tags ?? null, b.weightGrams ?? null,
          affiliateUrl ? false : b.requiresShipping ?? !b.isDigital, moderationStatus, rejectionReason,
          affiliateUrl ? "affiliate" : "sold", affiliateUrl, b.affiliateNetwork?.slice(0, 60) ?? null,
          shipCentsOf(b.shippingCents) ?? 0,
        ]
      );
      for (const v of b.variants ?? []) {
        await c.query(
          `INSERT INTO product_variants
             (product_id, name, sku, price_cents, inventory_count, option1_name, option1_value)
           VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [p.rows[0].id, v.name, v.sku ?? null, v.priceCents ?? null, v.inventoryCount ?? 0, v.option1Name ?? null, v.option1Value ?? null]
        );
      }
      return p.rows[0].id;
    });
    ok(
      res,
      { product: { id: productId, status: moderationStatus, ...(rejectionReason ? { rejectionReason } : {}) } },
      201
    );
  })
);

// GET /api/shop/products (public — approved only)
router.get(
  "/products",
  asyncHandler(async (req, res) => {
    const p = parsePagination(req.query);
    const conds = ["status='approved'"];
    const params: unknown[] = [];
    if (req.query.sellerId) { params.push(req.query.sellerId); conds.push(`seller_id=$${params.length}`); }
    if (req.query.category) { params.push(req.query.category); conds.push(`category=$${params.length}`); }
    if (req.query.q) { params.push(`%${req.query.q}%`); conds.push(`title ILIKE $${params.length}`); }
    const where = conds.join(" AND ");
    const countParams = [...params];
    params.push(p.limit, p.offset);
    const items = await query(
      `SELECT p.id, p.title, p.thumbnail_url, p.base_price_cents, p.compare_at_price_cents, p.category, p.kind,
              u.username AS seller_username, u.display_name AS seller_name
       FROM products p JOIN users u ON u.id = p.seller_id WHERE ${where} ORDER BY p.created_at DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    const count = await query<{ n: string }>(
      `SELECT COUNT(*)::int AS n FROM products WHERE ${where}`,
      countParams
    );
    ok(res, paginate(items.rows, Number(count.rows[0].n), p));
  })
);

// GET /api/shop/products/:productId (public detail)
router.get(
  "/products/:productId",
  asyncHandler(async (req, res) => {
    const { rows } = await query(
      `SELECT p.*, u.display_name AS seller_name, p.affiliate_url IS NOT NULL AS has_affiliate_link
       FROM products p JOIN users u ON u.id=p.seller_id WHERE p.id=$1`,
      [req.params.productId]
    );
    if (!rows[0]) throw notFound("Product not found");
    // The retailer link is only handed out through the tracked /out redirect.
    delete (rows[0] as Record<string, unknown>).affiliate_url;
    const variants = await query(
      "SELECT id, name, sku, price_cents, inventory_count, option1_name, option1_value FROM product_variants WHERE product_id=$1 AND is_enabled ORDER BY position NULLS LAST, created_at, name",
      [req.params.productId]
    );
    ok(res, { product: rows[0], variants: variants.rows });
  })
);

// PATCH /api/shop/products/:productId (owner or admin)
router.patch(
  "/products/:productId",
  authenticate,
  sellerRoles,
  asyncHandler(async (req: AuthedRequest, res) => {
    const owner = await query<{ seller_id: string }>(
      "SELECT seller_id FROM products WHERE id=$1",
      [req.params.productId]
    );
    if (!owner.rows[0]) throw notFound("Product not found");
    if (owner.rows[0].seller_id !== req.user!.id && req.user!.role !== "super_admin") {
      throw forbidden("Not your product");
    }
    const b = req.body as {
      title?: string; description?: string; basePriceCents?: number;
      inventoryCount?: number; imageUrls?: string[]; tags?: string[];
      affiliateUrl?: string; affiliateNetwork?: string; shippingCents?: number;
    };
    await assertCanSell(req.user!.id);
    if (b.affiliateUrl != null && !isHttpsUrl(b.affiliateUrl.trim())) throw badRequest("Affiliate link must be an https:// link");
    // Re-review if title/images/retailer link changed.
    const reReview = b.title != null || b.imageUrls != null || b.affiliateUrl != null;
    // Re-scan changed images (same policy as create): flagged → auto-reject.
    let nsfwRejected = false;
    let rejectionReason: string | null = null;
    for (const url of (b.imageUrls ?? []).slice(0, 5)) {
      try {
        if (await isRemoteImageNSFW(url)) {
          nsfwRejected = true;
          rejectionReason = "content-policy: image flagged NSFW";
          break;
        }
      } catch {
        /* unscannable — leave for manual review */
      }
    }
    const { rows } = await query(
      `UPDATE products SET
         title=COALESCE($1,title), description=COALESCE($2,description),
         base_price_cents=COALESCE($3,base_price_cents),
         inventory_count=COALESCE($4,inventory_count),
         image_urls=COALESCE($5,image_urls), tags=COALESCE($6,tags),
         thumbnail_url=COALESCE($7,thumbnail_url),
         status=CASE WHEN $8 THEN 'rejected' WHEN $9 THEN 'pending' ELSE status END,
         rejection_reason=CASE WHEN $8 THEN $10 WHEN $9 THEN NULL ELSE rejection_reason END,
         affiliate_url=COALESCE($12,affiliate_url), affiliate_network=COALESCE($13,affiliate_network),
         shipping_cents=COALESCE($14,shipping_cents),
         updated_at=NOW()
       WHERE id=$11 RETURNING id, title, status`,
      [
        b.title ?? null, b.description ?? null, b.basePriceCents ?? null,
        b.inventoryCount ?? null, b.imageUrls ?? null, b.tags ?? null,
        b.imageUrls?.[0] ?? null, nsfwRejected, reReview, rejectionReason,
        req.params.productId, b.affiliateUrl?.trim() ?? null, b.affiliateNetwork?.slice(0, 60) ?? null,
        shipCentsOf(b.shippingCents),
      ]
    );
    ok(res, { product: rows[0] });
  })
);

// DELETE /api/shop/products/:productId (soft delete → archived)
router.delete(
  "/products/:productId",
  authenticate,
  sellerRoles,
  asyncHandler(async (req: AuthedRequest, res) => {
    const owner = await query<{ seller_id: string }>(
      "SELECT seller_id FROM products WHERE id=$1",
      [req.params.productId]
    );
    if (!owner.rows[0]) throw notFound("Product not found");
    if (owner.rows[0].seller_id !== req.user!.id && req.user!.role !== "super_admin") {
      throw forbidden("Not your product");
    }
    await query("UPDATE products SET status='archived', updated_at=NOW() WHERE id=$1", [
      req.params.productId,
    ]);
    ok(res, { success: true });
  })
);

// GET /api/shop/sellers/:sellerId/storefront (public)
router.get(
  "/sellers/:sellerId/storefront",
  asyncHandler(async (req, res) => {
    const seller = await query(
      "SELECT display_name, bio, banner_url, avatar_url FROM users WHERE id=$1",
      [req.params.sellerId]
    );
    if (!seller.rows[0]) throw notFound("Seller not found");
    const products = await query(
      `SELECT id, title, thumbnail_url, base_price_cents, compare_at_price_cents, accepts_offers, is_digital, kind
       FROM products WHERE seller_id=$1 AND status='approved' ORDER BY created_at DESC`,
      [req.params.sellerId]
    );
    const live = await redisClientLiveShop(req.params.sellerId);
    ok(res, { seller: seller.rows[0], products: products.rows, liveShopActive: live });
  })
);

async function redisClientLiveShop(sellerId: string): Promise<boolean> {
  const r = await query<{ n: string }>(
    "SELECT COUNT(*)::int AS n FROM live_shops WHERE host_id=$1 AND status='live'",
    [sellerId]
  );
  return Number(r.rows[0].n) > 0;
}

// GET /api/shop/search (public full-text)
router.get(
  "/search",
  asyncHandler(async (req, res) => {
    const p = parsePagination(req.query);
    const q = (req.query.q as string) ?? "";
    const items = await query(
      `SELECT id, title, thumbnail_url, base_price_cents
       FROM products
       WHERE status='approved'
         AND ($1 = '' OR title ILIKE $2 OR description ILIKE $2
              OR EXISTS (SELECT 1 FROM unnest(COALESCE(tags,'{}')) tg WHERE tg ILIKE $2))
       ORDER BY sale_count DESC LIMIT $3 OFFSET $4`,
      [q, `%${q}%`, p.limit, p.offset]
    );
    ok(res, { items: items.rows });
  })
);

// POST /api/shop/checkout (premium or ultra)
router.post(
  "/checkout",
  // Anyone with an account can buy; a paid plan is not needed to shop.
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    const { items, shippingAddress, sourceVideoId, sourceChannelId } = req.body as {
      items: CartItem[];
      shippingAddress?: unknown;
      sourceVideoId?: string;
      sourceChannelId?: string;
    };
    if (!Array.isArray(items) || items.length === 0) {
      throw badRequest("No items");
    }

    const ids = items.map((i) => i.productId);
    const { rows: products } = await query<{
      id: string;
      seller_id: string;
      base_price_cents: number;
      inventory_count: number;
      track_inventory: boolean;
      status: string;
      kind: string;
      shipping_cents: number;
      requires_shipping: boolean;
      is_digital: boolean;
      platform_fee_percent: string | number | null;
      book_format: string | null;
      file_ready: boolean;
      pod_product_id: string | null;
    }>(
      `SELECT id, seller_id, base_price_cents, inventory_count, track_inventory, status, kind,
              shipping_cents, requires_shipping, is_digital, platform_fee_percent, book_format,
              (digital_uploaded_at IS NOT NULL) AS file_ready, pod_product_id
       FROM products WHERE id = ANY($1::uuid[])`,
      [ids]
    );
    if (products.length !== ids.length) throw badRequest("Some products not found");

    const sellerIds = new Set(products.map((p) => p.seller_id));
    if (sellerIds.size > 1) throw badRequest("All items must be from one seller");

    const sellerId = products[0].seller_id;
    if (products.some((p) => p.kind === "affiliate")) {
      throw badRequest("This item is sold by the retailer; use its Buy link", "AFFILIATE_ITEM");
    }
    const seller = await query<{ stripe_account_id: string | null; seller_status: string; role: string }>(
      "SELECT stripe_account_id, seller_status, role FROM users WHERE id = $1",
      [sellerId]
    );
    // The seller must be able to get paid (Stripe payouts finished), unless the
    // network itself is selling.
    if (!(await sellerPayoutsReady(sellerId)) && !(await networkKeepsAll(sellerId))) {
      throw badRequest("This seller can't take payments yet", "SELLER_PAYOUTS_NOT_READY");
    }
    if (seller.rows[0].seller_status === "suspended") throw badRequest("This shop is paused", "SELLER_SUSPENDED");

    // A flash sale running on the show this buyer came from: its price applies
    // while it lasts, up to the units the seller set.
    const flash = await activeFlashSale(isUuidish(sourceChannelId) ? sourceChannelId : null);

    let subtotal = 0;
    let shipping = 0;
    let feeExact = 0;
    for (const item of items) {
      const p = products.find((x) => x.id === item.productId)!;
      if (p.status !== "approved") throw badRequest("Product unavailable");
      // An ebook or audiobook can't be sold before its file is uploaded.
      if (p.is_digital && p.book_format && !p.file_ready) throw badRequest("This book's download isn't ready yet", "FILE_NOT_READY");
      if (p.track_inventory && p.inventory_count < item.quantity) {
        throw badRequest("Insufficient inventory", "OUT_OF_STOCK");
      }
      let unit = p.base_price_cents;
      // A size or color: its own price, and it must belong to this product.
      // Print-on-demand items with several choices need one picked.
      const vrows = await query<{ id: string; price_cents: number | null; is_enabled: boolean }>(
        "SELECT id, price_cents, is_enabled FROM product_variants WHERE product_id = $1",
        [p.id]
      );
      if (item.variantId) {
        const v = vrows.rows.find((x) => x.id === item.variantId);
        if (!v || !v.is_enabled) throw badRequest("That size or option isn't available", "VARIANT_UNAVAILABLE");
        if (v.price_cents != null && v.price_cents > 0) unit = v.price_cents;
      } else if (vrows.rows.filter((x) => x.is_enabled).length > 1 && p.pod_product_id) {
        throw badRequest("Pick a size or option first", "VARIANT_REQUIRED");
      }
      if (flash && flash.productId === p.id) {
        if (flash.unitsKey) {
          const left = await redisClient.decrby(flash.unitsKey, item.quantity);
          if (left < 0) {
            await redisClient.incrby(flash.unitsKey, item.quantity);
            throw badRequest("The flash sale sold out", "FLASH_SOLD_OUT");
          }
        }
        unit = flash.priceCents;
      }
      (item as CartItem & { unitCents?: number }).unitCents = unit;
      subtotal += unit * item.quantity;
      // Each product carries its own fee (12% by default, 10% for ebooks and audiobooks).
      feeExact += unit * item.quantity * feeRateOf(p.platform_fee_percent);
      if (p.requires_shipping && !p.is_digital) shipping += (p.shipping_cents ?? 0) * item.quantity;
    }

    const platformFee = Math.round(feeExact);

    // Bought during a live show: it ships with the buyer's other show buys from
    // this seller, so shipping is paid once (or capped, or free, as the seller set).
    let shipmentGroup: string | null = null;
    const showChannel = isUuidish(sourceChannelId) ? sourceChannelId! : null;
    if (shipping > 0 && (await isLiveSelling(showChannel, sellerId).catch(() => false))) {
      const top = Math.max(
        0,
        ...items.map((i) => {
          const p = products.find((x) => x.id === i.productId)!;
          return p.requires_shipping && !p.is_digital ? p.shipping_cents ?? 0 : 0;
        })
      );
      const q = await quoteShowShipping({ sellerId, buyerId: req.user!.id, channelId: showChannel, itemShipCents: top }).catch(() => null);
      if (q) {
        shipping = q.shipCents;
        shipmentGroup = q.group;
      }
    }

    const orderId = await transaction(async (c) => {
      const o = await c.query<{ id: string }>(
        `INSERT INTO orders
           (buyer_id, seller_id, status, subtotal_cents, platform_fee_cents, shipping_address,
            source_video_id, source_channel_id, shipping_cents, shipment_group, payout_status)
         VALUES ($1,$2,'pending',$3,$4,$5,$6,$7,$8,$9,'held') RETURNING id`,
        [
          req.user!.id, sellerId, subtotal, platformFee, shippingAddress ? JSON.stringify(shippingAddress) : null,
          isUuidish(sourceVideoId) ? sourceVideoId : null, isUuidish(sourceChannelId) ? sourceChannelId : null,
          shipping,
          shipmentGroup,
        ]
      );
      for (const item of items) {
        const p = products.find((x) => x.id === item.productId)!;
        await c.query(
          `INSERT INTO order_items (order_id, product_id, variant_id, quantity, unit_price_cents)
           VALUES ($1,$2,$3,$4,$5)`,
          [o.rows[0].id, item.productId, item.variantId ?? null, item.quantity, (item as CartItem & { unitCents?: number }).unitCents ?? p.base_price_cents]
        );
      }
      return o.rows[0].id;
    });

    // Reserve inventory temporarily (confirmed on webhook).
    // (Redis reservation keys omitted for brevity; webhook is source of truth.)

    // The network holds the payment and pays the seller once it's delivered
    // (services/sellerPayouts). Shipping goes to the seller; the fee is on items only.
    const pi = await stripe.paymentIntents.create({
      amount: subtotal + shipping,
      currency: "usd",
      transfer_group: `order-${orderId}`,
      metadata: { orderId, buyerId: req.user!.id, networkFeeCents: String(platformFee) },
    });
    await query("UPDATE orders SET stripe_payment_intent_id=$1 WHERE id=$2", [
      pi.id,
      orderId,
    ]);

    ok(res, { clientSecret: pi.client_secret, orderId, subtotalCents: subtotal, shippingCents: shipping });
  })
);

// POST /api/shop/orders/:orderId/fulfill (seller or admin)
router.post(
  "/orders/:orderId/fulfill",
  authenticate,
  requireRole("seller", "creator", "super_admin"),
  asyncHandler(async (req: AuthedRequest, res) => {
    const { trackingNumber, carrier } = req.body as {
      trackingNumber: string;
      carrier: string;
    };
    if (!trackingNumber?.trim()) throw badRequest("Tracking number required");
    const { rows } = await query<{ buyer_id: string; seller_id: string; status: string }>(
      "SELECT buyer_id, seller_id, status FROM orders WHERE id=$1",
      [req.params.orderId]
    );
    const order = rows[0];
    if (!order) throw notFound("Order not found");
    if (order.seller_id !== req.user!.id && req.user!.role !== "super_admin") {
      throw forbidden("Not your order");
    }
    if (!["paid", "processing", "shipped"].includes(order.status)) throw badRequest(`Can't ship a ${order.status} order`);

    // Orders in one box (combined shipping) ship together with one tracking number.
    await query(
      `UPDATE orders SET status='shipped', tracking_number=$1, shipping_carrier=$2,
         shipped_at=NOW(), updated_at=NOW()
        WHERE id=$3
           OR (shipment_group IS NOT NULL AND status IN ('paid','processing') AND seller_id=$4 AND buyer_id=$5
               AND shipment_group = (SELECT shipment_group FROM orders WHERE id=$3))`,
      [trackingNumber, carrier, req.params.orderId, order.seller_id, order.buyer_id]
    );
    const buyer = await query<{ email: string }>(
      "SELECT email FROM users WHERE id=$1",
      [order.buyer_id]
    );
    if (buyer.rows[0]) {
      await sendEmail(
        buyer.rows[0].email,
        "Your Haggle TV order shipped",
        `<p>Your order is on its way. ${escapeHtml(carrier)} tracking: ${escapeHtml(trackingNumber)}</p><p>See your orders: <a href="${env.FRONTEND_URL}/account/orders">${env.FRONTEND_URL}/account/orders</a></p>`,
        `Your Haggle TV order shipped. ${carrier}: ${trackingNumber}`
      );
    }
    ok(res, { success: true });
  })
);

// GET /api/shop/orders (seller)
router.get(
  "/orders",
  authenticate,
  requireRole("seller", "creator", "super_admin"),
  asyncHandler(async (req: AuthedRequest, res) => {
    const p = parsePagination(req.query);
    const statusFilter = req.query.status as string | undefined;
    const params: unknown[] = [req.user!.id];
    let where = "seller_id = $1";
    if (statusFilter) {
      params.push(statusFilter);
      where += ` AND status = $${params.length}::order_status`;
    }
    params.push(p.limit, p.offset);
    const items = await query(
      `SELECT id, order_number, buyer_id, status, subtotal_cents, refunded_cents, tracking_number, shipping_carrier,
              shipping_address, shipping_cents, created_at, shipment_group, shipped_at,
              payout_status, payout_cents, payout_released_at, label_url, label_cost_cents, tracking_status,
              platform_fee_cents,
              (SELECT u.display_name FROM users u WHERE u.id = orders.buyer_id) AS buyer_name,
              (SELECT string_agg(oi.quantity || ' × ' || p.title, ', ') FROM order_items oi JOIN products p ON p.id = oi.product_id
                WHERE oi.order_id = orders.id) AS items_summary
       FROM orders WHERE ${where}
       ORDER BY created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    const count = await query<{ n: string }>(
      `SELECT COUNT(*)::int AS n FROM orders WHERE ${where}`,
      params.slice(0, statusFilter ? 2 : 1)
    );
    ok(res, paginate(items.rows, Number(count.rows[0].n), p));
  })
);

// ─────────────────────── Haggle TV additions ───────────────────────

// GET/PUT /api/shop/show-shipping — the seller's default shipping for live shows:
// bundle (pay once per box), capped (at most $X per show), or free.
router.get(
  "/show-shipping",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    const { rows } = await query<{ mode: string; cap: number | null }>(
      "SELECT show_shipping_mode AS mode, show_shipping_cap_cents AS cap FROM users WHERE id=$1",
      [req.user!.id]
    );
    ok(res, { mode: rows[0]?.mode ?? "bundle", capCents: rows[0]?.cap ?? null });
  })
);
router.put(
  "/show-shipping",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    const { mode, capCents } = parseShowShipping(req.body);
    await query("UPDATE users SET show_shipping_mode=$2, show_shipping_cap_cents=$3 WHERE id=$1", [req.user!.id, mode, capCents]);
    ok(res, { mode, capCents });
  })
);

function escapeHtml(v: string): string {
  return String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

// GET /api/shop/products/:productId/out?v=&c=&src= — tracked jump to an
// affiliate product's retailer page (the network earns the retailer's commission).
router.get(
  "/products/:productId/out",
  asyncHandler(async (req, res) => {
    if (!isUuidish(req.params.productId)) throw notFound("Product not found");
    const { rows } = await query<{ affiliate_url: string | null; status: string }>(
      "SELECT affiliate_url, status FROM products WHERE id = $1",
      [req.params.productId]
    );
    const p = rows[0];
    if (!p?.affiliate_url || p.status !== "approved" || !isHttpsUrl(p.affiliate_url)) throw notFound("Product not found");
    const v = isUuidish(req.query.v) ? req.query.v : null;
    const c = isUuidish(req.query.c) ? req.query.c : null;
    const src = typeof req.query.src === "string" ? req.query.src.slice(0, 30) : "web";
    await query(
      `INSERT INTO affiliate_clicks (product_id, video_id, channel_id, source)
       SELECT $1, (SELECT id FROM videos WHERE id = $2), (SELECT id FROM channels WHERE id = $3), $4`,
      [req.params.productId, v, c, src]
    ).catch(() => undefined);
    await query("UPDATE products SET click_count = click_count + 1 WHERE id = $1", [req.params.productId]).catch(() => undefined);
    res.redirect(302, p.affiliate_url);
  })
);

// GET /api/shop/qr.png?u= — QR code image for TV apps that can't draw one
// (Roku). Only encodes links to this site.
router.get(
  "/qr.png",
  asyncHandler(async (req, res) => {
    const u = typeof req.query.u === "string" ? req.query.u : "";
    let ok2 = false;
    try {
      const url = new URL(u);
      const site = new URL(env.FRONTEND_URL);
      ok2 = url.protocol === "https:" && (url.host === site.host || url.host.endsWith(`.${site.host}`));
    } catch {
      ok2 = false;
    }
    if (!ok2 || u.length > 500) throw badRequest("Only links to this site");
    const png = await QRCode.toBuffer(u, { margin: 1, width: 320, errorCorrectionLevel: "M" });
    res.set("Content-Type", "image/png").set("Cache-Control", "public, max-age=86400").send(png);
  })
);

/** An order the caller may see: its buyer, its seller, or network staff. */
async function loadOrder(orderId: string) {
  if (!isUuidish(orderId)) throw notFound("Order not found");
  const { rows } = await query<{
    id: string; order_number: string; buyer_id: string; seller_id: string; status: string;
    subtotal_cents: number; refunded_cents: number; stripe_payment_intent_id: string | null;
    platform_fee_cents: number; payout_status: string | null; payout_transfer_id: string | null;
  }>(
    `SELECT id, order_number, buyer_id, seller_id, status, subtotal_cents, refunded_cents, stripe_payment_intent_id,
            platform_fee_cents, payout_status, payout_transfer_id
     FROM orders WHERE id = $1`,
    [orderId]
  );
  if (!rows[0]) throw notFound("Order not found");
  return rows[0];
}

// GET /api/shop/my-orders — the buyer's orders.
router.get(
  "/my-orders",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    const { rows } = await query(
      `SELECT o.id, o.order_number, o.status, o.subtotal_cents, o.refunded_cents, o.tracking_number, o.shipping_carrier,
              o.created_at, o.shipped_at, o.delivered_at, o.seller_id,
              (SELECT stars FROM seller_ratings r WHERE r.order_id = o.id) AS my_rating,
              u.display_name AS seller_name,
              COALESCE(json_agg(json_build_object('title', p.title, 'quantity', oi.quantity,
                'thumbnail_url', p.thumbnail_url, 'unit_price_cents', oi.unit_price_cents))
                FILTER (WHERE oi.id IS NOT NULL), '[]') AS items
       FROM orders o
       JOIN users u ON u.id = o.seller_id
       LEFT JOIN order_items oi ON oi.order_id = o.id
       LEFT JOIN products p ON p.id = oi.product_id
       WHERE o.buyer_id = $1 AND o.status <> 'pending'
       GROUP BY o.id, u.display_name
       ORDER BY o.created_at DESC LIMIT 100`,
      [req.user!.id]
    );
    ok(res, { items: rows });
  })
);

// POST /api/shop/orders/:orderId/delivered (seller or admin)
router.post(
  "/orders/:orderId/delivered",
  authenticate,
  requireRole("seller", "creator", "super_admin"),
  asyncHandler(async (req: AuthedRequest, res) => {
    const o = await loadOrder(req.params.orderId);
    if (o.seller_id !== req.user!.id && req.user!.role !== "super_admin") throw forbidden("Not your order");
    if (o.status !== "shipped") throw badRequest("Only shipped orders can be marked delivered");
    await query("UPDATE orders SET status='delivered', delivered_at=NOW(), updated_at=NOW() WHERE id=$1", [o.id]);
    ok(res, { status: "delivered" });
  })
);

// ─────────── prepaid shipping labels (Shippo) ───────────

/** The unshipped orders in this order's box (combined shipping), all the seller's. */
async function boxOf(orderId: string, sellerId: string) {
  const { rows } = await query<{
    id: string; buyer_id: string; status: string; shipping_address: Record<string, string> | null;
    payout_status: string | null; subtotal_cents: number; refunded_cents: number; platform_fee_cents: number;
    shipping_cents: number; label_cost_cents: number;
  }>(
    `SELECT id, buyer_id, status, shipping_address, payout_status, subtotal_cents, refunded_cents, platform_fee_cents,
            shipping_cents, label_cost_cents
       FROM orders
      WHERE seller_id = $2 AND status IN ('paid','processing')
        AND (id = $1 OR (shipment_group IS NOT NULL AND buyer_id = (SELECT buyer_id FROM orders WHERE id=$1)
             AND shipment_group = (SELECT shipment_group FROM orders WHERE id=$1)))`,
    [orderId, sellerId]
  );
  return rows;
}

async function shipFrom(sellerId: string): Promise<Record<string, string> | null> {
  const { rows } = await query<{ a: Record<string, string> | null }>(
    "SELECT COALESCE(ship_from_address, shipping_address) AS a FROM users WHERE id=$1",
    [sellerId]
  );
  return rows[0]?.a ?? null;
}

// GET/PUT /api/shop/ship-from — the seller's return address for labels.
router.get(
  "/ship-from",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    ok(res, { address: await shipFrom(req.user!.id), labels: shippoEnabled });
  })
);
router.put(
  "/ship-from",
  authenticate,
  validateBody(addressSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    await query("UPDATE users SET ship_from_address=$2 WHERE id=$1", [req.user!.id, JSON.stringify(req.body)]);
    ok(res, { address: req.body });
  })
);

function parcelOf(b: unknown): Parcel {
  const x = (b ?? {}) as Record<string, unknown>;
  const n = (k: string, min: number, max: number) => {
    const v = Number(x[k]);
    if (!Number.isFinite(v) || v < min || v > max) throw badRequest(`Check the package ${k.replace(/(Oz|In)$/, "")}`);
    return v;
  };
  return { weightOz: n("weightOz", 1, 2400), lengthIn: n("lengthIn", 1, 108), widthIn: n("widthIn", 1, 108), heightIn: n("heightIn", 0.25, 108) };
}

// POST /api/shop/orders/:orderId/label-rates { weightOz, lengthIn, widthIn, heightIn }
router.post(
  "/orders/:orderId/label-rates",
  authenticate,
  requireRole("seller", "creator", "super_admin"),
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!shippoEnabled) throw badRequest("Prepaid labels aren't switched on yet. Enter a tracking number instead.");
    const o = await loadOrder(req.params.orderId);
    if (o.seller_id !== req.user!.id && req.user!.role !== "super_admin") throw forbidden("Not your order");
    const box = await boxOf(o.id, o.seller_id);
    const to = box[0]?.shipping_address;
    if (!to?.line1) throw badRequest("This order has no shipping address");
    const from = await shipFrom(o.seller_id);
    if (!from?.line1) throw badRequest("Add your ship-from address first", "NO_SHIP_FROM");
    const rates = await labelRates(from, to, parcelOf(req.body));
    const held = box.filter((b) => b.payout_status === "held").reduce((n, b) => n + sellerShare(b), 0);
    ok(res, { rates, payoutCents: held, orders: box.length });
  })
);

// POST /api/shop/orders/:orderId/label { rateId } — buy it, ship the whole box.
router.post(
  "/orders/:orderId/label",
  authenticate,
  requireRole("seller", "creator", "super_admin"),
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!shippoEnabled) throw badRequest("Prepaid labels aren't switched on yet.");
    const o = await loadOrder(req.params.orderId);
    if (o.seller_id !== req.user!.id && req.user!.role !== "super_admin") throw forbidden("Not your order");
    const rateId = String(req.body?.rateId ?? "");
    if (!/^[a-f0-9]{20,64}$/i.test(rateId)) throw badRequest("Pick a shipping option");
    const box = await boxOf(o.id, o.seller_id);
    if (!box.length) throw badRequest("This order is already shipped");
    // The label is paid from the seller's held money for this box.
    const holder = box.filter((b) => b.payout_status === "held").sort((a, b) => sellerShare(b) - sellerShare(a))[0];
    if (!holder) throw badRequest("Labels are paid from the sale, and this one was already paid out. Ship it yourself and add tracking.");
    const lock = await redisClient.set(`label:lock:${o.id}`, "1", "EX", 120, "NX");
    if (!lock) throw badRequest("A label is already being made for this box");
    try {
      const label = await buyLabel(rateId);
      if (label.costCents > sellerShare(holder)) {
        // Still a valid label; the cost just exceeds what this sale pays out.
        logger.warn({ orderId: holder.id, cost: label.costCents }, "label costs more than the held payout");
      }
      const ids = box.map((b) => b.id);
      await query(
        `UPDATE orders SET status='shipped', tracking_number=$2, shipping_carrier=$3, shipped_at=NOW(), updated_at=NOW(),
                label_url=$4, shippo_transaction_id=$5
          WHERE id = ANY($1::uuid[])`,
        [ids, label.trackingNumber, label.carrier, label.labelUrl, label.transactionId]
      );
      await query("UPDATE orders SET label_cost_cents = label_cost_cents + $2 WHERE id=$1", [holder.id, label.costCents]);
      const buyer = await query<{ email: string }>("SELECT email FROM users WHERE id=$1", [box[0].buyer_id]);
      if (buyer.rows[0]) {
        await sendEmail(
          buyer.rows[0].email,
          "Your Haggle TV order shipped",
          `<p>Your order is on its way. ${escapeHtml(label.carrier)} tracking: ${escapeHtml(label.trackingNumber)}</p><p>See your orders: <a href="${env.FRONTEND_URL}/account/orders">${env.FRONTEND_URL}/account/orders</a></p>`,
          `Your Haggle TV order shipped. ${label.carrier}: ${label.trackingNumber}`
        ).catch(() => undefined);
      }
      ok(res, { labelUrl: label.labelUrl, trackingNumber: label.trackingNumber, carrier: label.carrier, costCents: label.costCents, orders: ids.length });
    } finally {
      await redisClient.del(`label:lock:${o.id}`);
    }
  })
);

// POST /api/shop/orders/:orderId/received — the buyer says it arrived: the seller is paid now.
router.post(
  "/orders/:orderId/received",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    const o = await loadOrder(req.params.orderId);
    if (o.buyer_id !== req.user!.id) throw forbidden("Not your order");
    if (!["shipped", "delivered"].includes(o.status)) throw badRequest("You can confirm it once it has shipped");
    await query(
      "UPDATE orders SET status='delivered', delivered_at=COALESCE(delivered_at, NOW()), updated_at=NOW() WHERE id=$1 OR (shipment_group IS NOT NULL AND shipment_group=(SELECT shipment_group FROM orders WHERE id=$1) AND buyer_id=$2 AND status='shipped')",
      [o.id, req.user!.id]
    );
    const box = await query<{ id: string }>(
      "SELECT id FROM orders WHERE (id=$1 OR (shipment_group IS NOT NULL AND shipment_group=(SELECT shipment_group FROM orders WHERE id=$1) AND buyer_id=$2)) AND payout_status='held'",
      [o.id, req.user!.id]
    );
    for (const b of box.rows) await releasePayout(b.id, "buyer_confirmed").catch(() => false);
    ok(res, { status: "delivered" });
  })
);

// POST /api/shop/orders/:orderId/refund { amountCents?, reason? } (seller or admin)
// Refunds through Stripe; the seller's share and the network fee are both
// taken back in proportion.
router.post(
  "/orders/:orderId/refund",
  authenticate,
  requireRole("seller", "creator", "super_admin"),
  asyncHandler(async (req: AuthedRequest, res) => {
    const o = await loadOrder(req.params.orderId);
    if (o.seller_id !== req.user!.id && req.user!.role !== "super_admin") throw forbidden("Not your order");
    if (!["paid", "processing", "shipped", "delivered"].includes(o.status)) throw badRequest(`Can't refund a ${o.status} order`);
    if (!o.stripe_payment_intent_id) throw badRequest("This order has no payment to refund");
    const left = (o.subtotal_cents ?? 0) - (o.refunded_cents ?? 0);
    const b = (req.body ?? {}) as { amountCents?: number; reason?: string };
    const amount = b.amountCents == null ? left : Math.round(Number(b.amountCents));
    if (!Number.isFinite(amount) || amount <= 0 || amount > left) throw badRequest(`Refund must be between $0.01 and $${(left / 100).toFixed(2)}`);
    await refundOrderPayment(
      {
        id: o.id,
        stripe_payment_intent_id: o.stripe_payment_intent_id,
        payout_status: o.payout_status,
        payout_transfer_id: o.payout_transfer_id,
        subtotal_cents: o.subtotal_cents,
        platform_fee_cents: o.platform_fee_cents,
        refunded_cents: o.refunded_cents ?? 0,
      },
      amount
    );
    const full = amount === left;
    await query(
      `UPDATE orders SET refunded_cents = refunded_cents + $2, refund_reason = $3, refunded_at = NOW(),
         status = CASE WHEN $4 THEN 'refunded'::order_status ELSE status END, updated_at = NOW()
       WHERE id = $1`,
      [o.id, amount, b.reason?.slice(0, 500) ?? null, full]
    );
    // Take back the creator's share of what was refunded (if not paid out yet).
    if (full) {
      await query("DELETE FROM creator_earnings WHERE source = 'haggle_referral' AND source_id = $1 AND NOT is_paid_out", [o.id]);
    } else {
      await query(
        `INSERT INTO creator_earnings (creator_id, source, source_id, gross_cents, platform_fee_cents, stripe_fee_cents, net_cents)
         SELECT creator_id, 'haggle_referral', source_id, -$2::int, 0, 0, -FLOOR($2 * $3)::int
           FROM creator_earnings WHERE source = 'haggle_referral' AND source_id = $1 AND net_cents > 0 LIMIT 1`,
        // The creator's rate on this order: half of its fee rate.
        [o.id, amount, (o.subtotal_cents > 0 ? o.platform_fee_cents / o.subtotal_cents : PLATFORM_FEE.shop) * REFERRAL_PART_OF_FEE]
      );
    }
    const buyer = await query<{ email: string }>("SELECT email FROM users WHERE id=$1", [o.buyer_id]);
    if (buyer.rows[0]) {
      const msg = `We refunded $${(amount / 100).toFixed(2)} for order ${o.order_number}. It can take 5 to 10 business days to show on your statement.`;
      await sendEmail(buyer.rows[0].email, "Your Haggle TV refund", `<p>${msg}</p>`, msg).catch(() => undefined);
    }
    ok(res, { refundedCents: amount, status: full ? "refunded" : o.status });
  })
);

// POST /api/shop/orders/:orderId/cancel — drop an order that was never paid (buyer, seller or admin).
router.post(
  "/orders/:orderId/cancel",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    const o = await loadOrder(req.params.orderId);
    const mine = o.buyer_id === req.user!.id || o.seller_id === req.user!.id || req.user!.role === "super_admin";
    if (!mine) throw forbidden("Not your order");
    if (o.status !== "pending") throw badRequest("Paid orders are refunded, not cancelled");
    if (o.stripe_payment_intent_id) {
      await stripe.paymentIntents.cancel(o.stripe_payment_intent_id).catch(() => undefined);
    }
    await query("UPDATE orders SET status='cancelled', cancelled_at=NOW(), updated_at=NOW() WHERE id=$1", [o.id]);
    ok(res, { status: "cancelled" });
  })
);

export default router;

export function parseShowShipping(body: unknown): { mode: ShowShippingMode; capCents: number | null } {
  const b = (body ?? {}) as { mode?: unknown; capCents?: unknown };
  const mode = String(b.mode ?? "bundle") as ShowShippingMode;
  if (!SHOW_SHIPPING_MODES.includes(mode)) throw badRequest("Shipping must be bundle, capped or free");
  let capCents: number | null = null;
  if (mode === "capped") {
    capCents = Math.round(Number(b.capCents));
    if (!Number.isFinite(capCents) || capCents < 0 || capCents > 50000) throw badRequest("Shipping cap must be $0 to $500");
  }
  return { mode, capCents };
}

/** The flash sale live on a channel right now, if any. */
async function activeFlashSale(channelId: string | null): Promise<{ productId: string; priceCents: number; unitsKey: string | null } | null> {
  if (!channelId) return null;
  const id = await redisClient.get(`flashsale:active:${channelId}`);
  if (!id) return null;
  const { rows } = await query<{ product_id: string; sale_price_cents: number; max_units: number | null }>(
    "SELECT product_id, sale_price_cents, max_units FROM flash_sales WHERE id=$1 AND is_active AND NOW() BETWEEN starts_at AND ends_at",
    [id]
  );
  const f = rows[0];
  if (!f) return null;
  return { productId: f.product_id, priceCents: f.sale_price_cents, unitsKey: f.max_units != null ? `flashsale:inventory:${id}` : null };
}
