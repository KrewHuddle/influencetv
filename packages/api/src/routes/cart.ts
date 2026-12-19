import { Router, type Router as ExpressRouter } from "express";
import { query } from "../config/database";
import { redisClient } from "../config/redis";
import { authenticate } from "../middleware/auth";
import { asyncHandler } from "../utils/asyncHandler";
import { ok } from "../utils/response";
import { badRequest, notFound } from "../middleware/errorHandler";
import type { AuthedRequest } from "../types";

const router: ExpressRouter = Router();
const key = (userId: string) => `cart:${userId}`;

interface StoredItem {
  productId: string;
  variantId?: string | null;
  title: string;
  priceCents: number;
  thumbnail?: string | null;
  quantity: number;
  /** Nothing to ship (an ebook or audiobook). */
  digital?: boolean;
}

/** A cart line: the product, or the product in one size or color. */
const lineKey = (productId: string, variantId?: string | null) => (variantId ? `${productId}:${variantId}` : productId);

async function readCart(userId: string): Promise<StoredItem[]> {
  const hash = await redisClient.hgetall(key(userId));
  return Object.values(hash).map((v) => JSON.parse(v) as StoredItem);
}

router.use(authenticate);

// GET /api/cart
router.get(
  "/",
  asyncHandler(async (req: AuthedRequest, res) => {
    const items = await readCart(req.user!.id);
    const subtotalCents = items.reduce((n, i) => n + i.priceCents * i.quantity, 0);
    ok(res, { items, subtotalCents });
  })
);

// POST /api/cart/items { productId, quantity, variantId? }
router.post(
  "/items",
  asyncHandler(async (req: AuthedRequest, res) => {
    const { productId, quantity, variantId } = req.body as { productId?: string; quantity?: number; variantId?: string };
    if (!productId) throw badRequest("productId required");
    const qty = Math.max(1, quantity ?? 1);

    const { rows } = await query<{ title: string; base_price_cents: number; thumbnail_url: string | null; status: string; is_digital: boolean }>(
      "SELECT title, base_price_cents, thumbnail_url, status, is_digital FROM products WHERE id = $1",
      [productId]
    );
    const p = rows[0];
    if (!p) throw notFound("Product not found");
    if (p.status !== "approved") throw badRequest("Product not available");

    // A size or color is its own cart line, at its own price.
    let title = p.title;
    let price = p.base_price_cents;
    if (variantId) {
      const v = await query<{ name: string | null; price_cents: number | null }>(
        "SELECT name, price_cents FROM product_variants WHERE id = $1 AND product_id = $2 AND is_enabled",
        [variantId, productId]
      );
      if (!v.rows[0]) throw badRequest("That size or option isn't available");
      if (v.rows[0].name) title = `${p.title} — ${v.rows[0].name}`;
      if (v.rows[0].price_cents) price = v.rows[0].price_cents;
    }
    const field = lineKey(productId, variantId);
    const existing = await redisClient.hget(key(req.user!.id), field);
    const prevQty = existing ? (JSON.parse(existing) as StoredItem).quantity : 0;
    const item: StoredItem = {
      productId, variantId: variantId ?? null, title,
      priceCents: price, thumbnail: p.thumbnail_url, quantity: prevQty + qty,
      digital: p.is_digital,
    };
    await redisClient.hset(key(req.user!.id), field, JSON.stringify(item));
    ok(res, { item }, 201);
  })
);

// PATCH /api/cart/items/:productId { quantity }
router.patch(
  "/items/:productId",
  asyncHandler(async (req: AuthedRequest, res) => {
    const { quantity } = req.body as { quantity?: number };
    const raw = await redisClient.hget(key(req.user!.id), req.params.productId);
    if (!raw) throw notFound("Not in cart");
    const item = JSON.parse(raw) as StoredItem;
    item.quantity = Math.max(1, quantity ?? 1);
    await redisClient.hset(key(req.user!.id), req.params.productId, JSON.stringify(item));
    ok(res, { item });
  })
);

// DELETE /api/cart/items/:productId
router.delete(
  "/items/:productId",
  asyncHandler(async (req: AuthedRequest, res) => {
    await redisClient.hdel(key(req.user!.id), req.params.productId);
    ok(res, { success: true });
  })
);

// DELETE /api/cart  (clear)
router.delete(
  "/",
  asyncHandler(async (req: AuthedRequest, res) => {
    await redisClient.del(key(req.user!.id));
    ok(res, { success: true });
  })
);

export default router;
