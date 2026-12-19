import { Router, type Router as ExpressRouter } from "express";
import { query } from "../config/database";
import { authenticate } from "../middleware/auth";
import { requireRole } from "../middleware/requireRole";
import { asyncHandler } from "../utils/asyncHandler";
import { ok } from "../utils/response";
import { badRequest, forbidden } from "../middleware/errorHandler";
import {
  connectionFor,
  disconnect,
  forwardOrder,
  listShops,
  PrintifyError,
  saveConnection,
  syncProducts,
} from "../services/printify";
import type { AuthedRequest } from "../types";

/** Studio → Print on demand: connect Printify, import products, see what's in flight. */
const router: ExpressRouter = Router();
router.use(authenticate, requireRole("seller", "creator", "super_admin"));

const tokenOf = (v: unknown): string => {
  const t = typeof v === "string" ? v.trim() : "";
  if (t.length < 20 || t.length > 4000 || /\s/.test(t)) throw badRequest("Paste the whole Printify access token");
  return t;
};
const shipCents = (v: unknown, fallback = 499): number => {
  const n = Number(v);
  return v == null || v === "" || !Number.isFinite(n) ? fallback : Math.min(5000, Math.max(0, Math.round(n)));
};
const friendly = (err: unknown): never => {
  if (err instanceof PrintifyError) throw badRequest(err.message, "PRINTIFY");
  throw err;
};

async function assertSeller(req: AuthedRequest): Promise<void> {
  if (req.user!.role === "super_admin") return;
  const { rows } = await query<{ s: string | null }>("SELECT seller_status AS s FROM users WHERE id = $1", [req.user!.id]);
  if (rows[0]?.s !== "approved") throw forbidden("Your Haggle TV shop needs to be approved first");
}

// GET /api/pod/printify — the connection (never the token) and recent orders.
router.get(
  "/printify",
  asyncHandler(async (req: AuthedRequest, res) => {
    const { rows } = await query(
      `SELECT c.id, c.shop_id AS "shopId", c.shop_title AS "shopTitle", c.default_shipping_cents AS "shippingCents",
              c.status, c.last_error AS "lastError", c.last_synced_at AS "lastSyncedAt",
              (SELECT COUNT(*)::int FROM products p WHERE p.pod_connection_id = c.id AND p.status = 'approved') AS "forSale",
              (SELECT COUNT(*)::int FROM products p WHERE p.pod_connection_id = c.id AND p.status = 'pending') AS "inReview"
         FROM pod_connections c WHERE c.seller_id = $1 AND c.provider = 'printify' AND c.status <> 'disconnected'`,
      [req.user!.id]
    );
    const orders = rows[0]
      ? (
          await query(
            `SELECT DISTINCT ON (o.created_at, o.id) o.id, o.order_number AS "orderNumber", o.status::text AS status, o.pod_order_id AS "printifyOrderId",
                    o.pod_status AS "printifyStatus", o.pod_error AS "problem", o.tracking_number AS "tracking", o.created_at AS "createdAt"
               FROM orders o JOIN order_items oi ON oi.order_id = o.id JOIN products p ON p.id = oi.product_id
              WHERE p.pod_connection_id = $1 AND o.status::text <> 'pending'
              ORDER BY o.created_at DESC, o.id LIMIT 30`,
            [rows[0].id]
          )
        ).rows
      : [];
    ok(res, { connection: rows[0] ?? null, orders });
  })
);

// POST /api/pod/printify/shops { token } — check a token and list its stores.
router.post(
  "/printify/shops",
  asyncHandler(async (req: AuthedRequest, res) => {
    await assertSeller(req);
    const shops = await listShops(tokenOf(req.body?.token)).catch(friendly);
    ok(res, {
      shops: shops.map((s) => ({ id: String(s.id), title: s.title, salesChannel: s.sales_channel, isApi: /api|custom|disconnected/i.test(s.sales_channel ?? "") })),
    });
  })
);

// POST /api/pod/printify/connect { token, shopId, shippingCents } — save it, set up webhooks, import products.
router.post(
  "/printify/connect",
  asyncHandler(async (req: AuthedRequest, res) => {
    await assertSeller(req);
    const token = tokenOf(req.body?.token);
    const shops = await listShops(token).catch(friendly);
    const shop = shops.find((s) => String(s.id) === String(req.body?.shopId));
    if (!shop) throw badRequest("Pick one of your Printify stores");
    await saveConnection(req.user!.id, token, shop, shipCents(req.body?.shippingCents));
    const c = await connectionFor({ sellerId: req.user!.id });
    const result = await syncProducts(c!, req.user!.role === "super_admin").catch(friendly);
    ok(res, { connected: true, ...result });
  })
);

// POST /api/pod/printify/sync — import or refresh every product.
router.post(
  "/printify/sync",
  asyncHandler(async (req: AuthedRequest, res) => {
    const c = await connectionFor({ sellerId: req.user!.id });
    if (!c) throw badRequest("Connect Printify first");
    const result = await syncProducts(c, req.user!.role === "super_admin").catch(async (err) => {
      await query("UPDATE pod_connections SET status = 'error', last_error = $2 WHERE id = $1", [c.id, (err as Error).message.slice(0, 500)]);
      return friendly(err);
    });
    ok(res, result);
  })
);

// PATCH /api/pod/printify { shippingCents } — shipping the buyer pays per item.
router.patch(
  "/printify",
  asyncHandler(async (req: AuthedRequest, res) => {
    const c = await connectionFor({ sellerId: req.user!.id });
    if (!c) throw badRequest("Connect Printify first");
    const cents = shipCents(req.body?.shippingCents, c.default_shipping_cents);
    await query("UPDATE pod_connections SET default_shipping_cents = $2, updated_at = NOW() WHERE id = $1", [c.id, cents]);
    await query("UPDATE products SET shipping_cents = $2, updated_at = NOW() WHERE pod_connection_id = $1", [c.id, cents]);
    ok(res, { shippingCents: cents });
  })
);

// POST /api/pod/printify/orders/:orderId/retry — send a stuck order again.
router.post(
  "/printify/orders/:orderId/retry",
  asyncHandler(async (req: AuthedRequest, res) => {
    const own = await query("SELECT 1 FROM orders WHERE id = $1 AND (seller_id = $2 OR $3)", [
      req.params.orderId,
      req.user!.id,
      req.user!.role === "super_admin",
    ]);
    if (!own.rows.length) throw forbidden("Not your order");
    await query("UPDATE orders SET pod_attempts = 0, pod_checked_at = NULL WHERE id = $1", [req.params.orderId]);
    ok(res, { result: await forwardOrder(req.params.orderId) });
  })
);

// DELETE /api/pod/printify — disconnect (products come off sale).
router.delete(
  "/printify",
  asyncHandler(async (req: AuthedRequest, res) => {
    await disconnect(req.user!.id);
    ok(res, { disconnected: true });
  })
);

export default router;
