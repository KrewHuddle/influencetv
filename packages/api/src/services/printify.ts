import crypto from "crypto";
import { query, transaction } from "../config/database";
import { redisClient } from "../config/redis";
import { env } from "../config/env";
import { logger } from "../config/logger";
import { sendEmail } from "../config/email";
import { open, seal } from "../utils/secretBox";

/**
 * Printify print-on-demand, without Shopify. A seller pastes a Printify
 * personal access token and picks their "API" store. Their Printify products
 * are copied into Haggle TV (with sizes and colors as variants). When a buyer
 * pays, the order is sent to Printify and put into production; Printify bills
 * the seller's Printify account for printing and shipping. Shipment and
 * delivery come back by webhook, so the buyer gets tracking and the seller's
 * payout is released as for any shipped order.
 */
// PRINTIFY_API_BASE only for local tests against a stand-in server.
const BASE = process.env.PRINTIFY_API_BASE ?? "https://api.printify.com/v1";
export const WEBHOOK_TOPICS = [
  "order:updated",
  "order:sent-to-production",
  "order:shipment:created",
  "order:shipment:delivered",
  "product:publish:started",
  "product:updated",
  "product:deleted",
] as const;

export class PrintifyError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
  }
}

/** One Printify API call with the seller's token. */
export async function printify<T>(token: string, method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json;charset=utf-8",
      "user-agent": "InfluenceTV-HaggleTV",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!res.ok) {
    const j = json as { message?: string; errors?: { reason?: string } } | null;
    const msg =
      res.status === 401 || res.status === 403
        ? "Printify didn't accept the access token. Make a new one in Printify (My Profile → Connections) and connect again."
        : j?.errors?.reason ?? j?.message ?? `Printify answered ${res.status}`;
    throw new PrintifyError(msg, res.status);
  }
  return json as T;
}

export interface PrintifyShop {
  id: number;
  title: string;
  sales_channel: string;
}
export const listShops = (token: string) => printify<PrintifyShop[]>(token, "GET", "/shops.json");

interface PfVariant {
  id: number;
  sku?: string;
  price: number;
  cost?: number;
  title: string;
  is_enabled: boolean;
  is_default?: boolean;
  is_available?: boolean;
}
interface PfProduct {
  id: string;
  title: string;
  description?: string;
  tags?: string[];
  visible?: boolean;
  is_locked?: boolean;
  variants: PfVariant[];
  images: { src: string; variant_ids?: number[]; position?: string; is_default?: boolean }[];
}

export interface PodConnection {
  id: string;
  seller_id: string;
  token: string;
  shop_id: string;
  shop_title: string | null;
  default_shipping_cents: number;
  webhook_secret: string | null;
}

export async function connectionFor(where: { sellerId?: string; id?: string }): Promise<PodConnection | null> {
  const { rows } = await query<{
    id: string; seller_id: string; token_sealed: string; webhook_secret_sealed: string | null; shop_id: string;
    shop_title: string | null; default_shipping_cents: number;
  }>(
    `SELECT id, seller_id, token_sealed, webhook_secret_sealed, shop_id, shop_title, default_shipping_cents
       FROM pod_connections WHERE provider = 'printify' AND status <> 'disconnected' AND ${where.id ? "id = $1" : "seller_id = $1"}`,
    [where.id ?? where.sellerId]
  );
  const r = rows[0];
  if (!r) return null;
  return {
    id: r.id,
    seller_id: r.seller_id,
    token: open(r.token_sealed),
    shop_id: r.shop_id,
    shop_title: r.shop_title,
    default_shipping_cents: r.default_shipping_cents,
    webhook_secret: r.webhook_secret_sealed ? open(r.webhook_secret_sealed) : null,
  };
}

/** Save (or replace) a seller's connection and register our webhooks on the shop. */
export async function saveConnection(sellerId: string, token: string, shop: PrintifyShop, shippingCents: number): Promise<string> {
  const secret = crypto.randomBytes(24).toString("hex");
  const { rows } = await query<{ id: string }>(
    `INSERT INTO pod_connections (seller_id, provider, token_sealed, webhook_secret_sealed, shop_id, shop_title, default_shipping_cents, status, last_error)
     VALUES ($1, 'printify', $2, $3, $4, $5, $6, 'active', NULL)
     ON CONFLICT (seller_id, provider) DO UPDATE SET token_sealed = EXCLUDED.token_sealed,
       webhook_secret_sealed = EXCLUDED.webhook_secret_sealed, shop_id = EXCLUDED.shop_id, shop_title = EXCLUDED.shop_title,
       default_shipping_cents = EXCLUDED.default_shipping_cents, status = 'active', last_error = NULL, updated_at = NOW()
     RETURNING id`,
    [sellerId, seal(token), seal(secret), String(shop.id), shop.title.slice(0, 200), shippingCents]
  );
  const id = rows[0].id;
  await registerWebhooks(token, String(shop.id), id, secret);
  return id;
}

const webhookUrl = (connectionId: string) => `${env.PUBLIC_API_URL.replace(/\/$/, "")}/api/webhooks/printify/${connectionId}`;

/** Point each topic at our webhook (replacing any of ours from an earlier connection). */
async function registerWebhooks(token: string, shopId: string, connectionId: string, secret: string): Promise<void> {
  const url = webhookUrl(connectionId);
  const host = new URL(url).host;
  const existing = await printify<{ id: string; topic: string; url: string }[]>(token, "GET", `/shops/${shopId}/webhooks.json`).catch(() => []);
  for (const w of existing) {
    if (w.url.includes("/api/webhooks/printify/")) {
      await printify(token, "DELETE", `/shops/${shopId}/webhooks/${w.id}.json?host=${encodeURIComponent(new URL(w.url).host)}`).catch(() => undefined);
    }
  }
  for (const topic of WEBHOOK_TOPICS) {
    await printify(token, "POST", `/shops/${shopId}/webhooks.json`, { topic, url, secret }).catch((err: Error) =>
      logger.warn({ err: err.message, topic, host }, "printify webhook not registered")
    );
  }
}

/** Disconnect: stop webhooks, take the products off sale. */
export async function disconnect(sellerId: string): Promise<void> {
  const c = await connectionFor({ sellerId });
  if (c) {
    const hooks = await printify<{ id: string; url: string }[]>(c.token, "GET", `/shops/${c.shop_id}/webhooks.json`).catch(() => []);
    for (const w of hooks) {
      if (w.url === webhookUrl(c.id)) {
        await printify(c.token, "DELETE", `/shops/${c.shop_id}/webhooks/${w.id}.json?host=${encodeURIComponent(new URL(w.url).host)}`).catch(() => undefined);
      }
    }
    await query("UPDATE products SET status = 'archived', updated_at = NOW() WHERE pod_connection_id = $1 AND status IN ('approved','pending')", [c.id]);
  }
  await query("UPDATE pod_connections SET status = 'disconnected', updated_at = NOW() WHERE seller_id = $1 AND provider = 'printify'", [sellerId]);
}

/** HMAC-SHA256 of the raw body with our secret, as Printify signs it ("sha256=<hex>"). */
export function validSignature(raw: Buffer, header: string | undefined, secret: string): boolean {
  if (!header) return false;
  const want = `sha256=${crypto.createHmac("sha256", secret).update(raw).digest("hex")}`;
  const a = Buffer.from(header);
  const b = Buffer.from(want);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// ─────────────────────────── products ───────────────────────────

const stripHtml = (h?: string) =>
  (h ?? "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|li|div|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/** Copy one Printify product into Haggle TV (insert or update). Returns the Haggle product id, or null if it isn't sellable. */
export async function upsertProduct(c: PodConnection, p: PfProduct, autoApprove: boolean): Promise<string | null> {
  const variants = p.variants.filter((v) => v.is_enabled && v.is_available !== false);
  const existing = await query<{ id: string; status: string }>(
    "SELECT id, status FROM products WHERE pod_connection_id = $1 AND pod_product_id = $2",
    [c.id, p.id]
  );
  if (!variants.length || p.visible === false) {
    if (existing.rows[0]) await query("UPDATE products SET status = 'archived', updated_at = NOW() WHERE id = $1", [existing.rows[0].id]);
    return null;
  }
  const def = p.images.find((i) => i.is_default) ?? p.images[0];
  const images = [def, ...p.images.filter((i) => i !== def)].filter(Boolean).slice(0, 8).map((i) => i!.src);
  const base = Math.min(...variants.map((v) => v.price));
  const desc = stripHtml(p.description).slice(0, 8000);
  return transaction(async (cl) => {
    let id = existing.rows[0]?.id;
    if (id) {
      await cl.query(
        `UPDATE products SET title = $2, description = $3, base_price_cents = $4, thumbnail_url = $5, image_urls = $6, tags = $7,
                status = CASE WHEN status = 'archived' THEN $8 ELSE status END, updated_at = NOW()
          WHERE id = $1`,
        [id, p.title.slice(0, 500), desc, base, images[0] ?? null, images, (p.tags ?? []).slice(0, 20), autoApprove ? "approved" : "pending"]
      );
    } else {
      const r = await cl.query<{ id: string }>(
        `INSERT INTO products (seller_id, title, description, category, is_digital, base_price_cents, inventory_count, track_inventory,
            thumbnail_url, image_urls, tags, requires_shipping, status, kind, shipping_cents, pod_connection_id, pod_product_id)
         VALUES ($1,$2,$3,'print-on-demand',false,$4,0,false,$5,$6,$7,true,$8,'sold',$9,$10,$11) RETURNING id`,
        [c.seller_id, p.title.slice(0, 500), desc, base, images[0] ?? null, images, (p.tags ?? []).slice(0, 20),
         autoApprove ? "approved" : "pending", c.default_shipping_cents, c.id, p.id]
      );
      id = r.rows[0].id;
    }
    // Variants: keep the ids buyers already have in carts stable.
    const have = await cl.query<{ id: string; pod_variant_id: string }>(
      "SELECT id, pod_variant_id FROM product_variants WHERE product_id = $1 AND pod_variant_id IS NOT NULL",
      [id]
    );
    const byPf = new Map(have.rows.map((r) => [r.pod_variant_id, r.id]));
    const seen = new Set<string>();
    for (const [pos, v] of p.variants.entries()) {
      const key = String(v.id);
      seen.add(key);
      const enabled = v.is_enabled && v.is_available !== false;
      const vid = byPf.get(key);
      if (vid) {
        await cl.query(
          "UPDATE product_variants SET name = $2, sku = $3, price_cents = $4, is_enabled = $5, option1_name = 'Option', option1_value = $2, position = $6 WHERE id = $1",
          [vid, v.title.slice(0, 255), v.sku?.slice(0, 100) ?? null, v.price, enabled, pos]
        );
      } else if (enabled) {
        await cl.query(
          `INSERT INTO product_variants (product_id, name, sku, price_cents, inventory_count, option1_name, option1_value, pod_variant_id, is_enabled, position)
           VALUES ($1,$2,$3,$4,0,'Option',$2,$5,true,$6)`,
          [id, v.title.slice(0, 255), v.sku?.slice(0, 100) ?? null, v.price, key, pos]
        );
      }
    }
    for (const [pf, vid] of byPf) if (!seen.has(pf)) await cl.query("UPDATE product_variants SET is_enabled = false WHERE id = $1", [vid]);
    return id;
  });
}

/** Copy every product in the seller's Printify store. */
export async function syncProducts(c: PodConnection, autoApprove: boolean): Promise<{ imported: number; skipped: number }> {
  let page = 1;
  let imported = 0;
  let skipped = 0;
  const seen = new Set<string>();
  for (;;) {
    const r = await printify<{ data: PfProduct[]; last_page: number }>(c.token, "GET", `/shops/${c.shop_id}/products.json?limit=50&page=${page}`);
    for (const p of r.data ?? []) {
      seen.add(p.id);
      if (await upsertProduct(c, p, autoApprove)) imported++;
      else skipped++;
    }
    if (!r.last_page || page >= r.last_page || page >= 40) break;
    page++;
  }
  // Products deleted in Printify come off sale here.
  await query(
    `UPDATE products SET status = 'archived', updated_at = NOW()
      WHERE pod_connection_id = $1 AND status IN ('approved','pending') AND NOT (pod_product_id = ANY($2::text[]))`,
    [c.id, [...seen]]
  );
  await query("UPDATE pod_connections SET last_synced_at = NOW(), status = 'active', last_error = NULL WHERE id = $1", [c.id]);
  return { imported, skipped };
}

export async function syncOneProduct(c: PodConnection, productId: string, autoApprove: boolean): Promise<string | null> {
  const p = await printify<PfProduct>(c.token, "GET", `/shops/${c.shop_id}/products/${productId}.json`);
  return upsertProduct(c, p, autoApprove);
}

// ─────────────────────────── orders ───────────────────────────

interface Addr {
  name?: string; line1?: string; line2?: string; city?: string; state?: string; zip?: string; postalCode?: string; country?: string; phone?: string;
}

/**
 * Send a paid order's print-on-demand items to Printify and put it into
 * production. Safe to call more than once: Printify refuses a second order
 * with the same external_id, and we record the Printify order id.
 */
export async function forwardOrder(orderId: string): Promise<"sent" | "none" | "error"> {
  const { rows } = await query<{
    id: string; seller_id: string; status: string; pod_order_id: string | null; shipping_address: Addr | null;
    email: string | null; buyer_name: string | null; pod_attempts: number;
  }>(
    `SELECT o.id, o.seller_id, o.status::text AS status, o.pod_order_id, o.shipping_address, u.email,
            COALESCE(u.display_name, u.username) AS buyer_name, o.pod_attempts
       FROM orders o JOIN users u ON u.id = o.buyer_id WHERE o.id = $1`,
    [orderId]
  );
  const o = rows[0];
  if (!o || o.pod_order_id || !["paid", "processing"].includes(o.status)) return "none";
  const items = await query<{ product_id: string; quantity: number; pod_product_id: string; pod_variant_id: string | null; connection_id: string }>(
    `SELECT p.pod_product_id, oi.quantity, oi.product_id, v.pod_variant_id, p.pod_connection_id AS connection_id
       FROM order_items oi JOIN products p ON p.id = oi.product_id
       LEFT JOIN product_variants v ON v.id = oi.variant_id
      WHERE oi.order_id = $1 AND p.pod_product_id IS NOT NULL`,
    [orderId]
  );
  if (!items.rows.length) return "none";
  const c = await connectionFor({ id: items.rows[0].connection_id });
  const fail = async (msg: string) => {
    await query("UPDATE orders SET pod_error = $2, pod_attempts = pod_attempts + 1, pod_checked_at = NOW() WHERE id = $1", [orderId, msg.slice(0, 500)]);
    if (o.pod_attempts === 0) await tellSellerProblem(o.seller_id, orderId, msg);
    return "error" as const;
  };
  if (!c) return fail("The seller's Printify account isn't connected");
  const a = o.shipping_address ?? {};
  if (!a.line1 || !a.city || !(a.zip ?? a.postalCode)) return fail("The order has no complete shipping address");

  const lineItems = [];
  for (const it of items.rows) {
    let variant = it.pod_variant_id;
    if (!variant) {
      // Bought without picking a size/color: only fine when there's one choice.
      const only = await query<{ pod_variant_id: string }>(
        "SELECT pod_variant_id FROM product_variants WHERE product_id = $1 AND is_enabled AND pod_variant_id IS NOT NULL",
        [it.product_id]
      );
      if (only.rows.length !== 1) return fail("An item was bought without a size or color picked");
      variant = only.rows[0].pod_variant_id;
    }
    lineItems.push({ product_id: it.pod_product_id, variant_id: Number(variant), quantity: it.quantity });
  }
  const full = (a.name ?? o.buyer_name ?? "Customer").trim();
  const [first, ...rest] = full.split(/\s+/);
  const address_to = {
    first_name: first || "Customer",
    last_name: rest.join(" ") || "-",
    email: o.email ?? undefined,
    phone: a.phone || undefined,
    country: (a.country || "US").toUpperCase(),
    region: a.state ?? "",
    address1: a.line1,
    address2: a.line2 || undefined,
    city: a.city,
    zip: a.zip ?? a.postalCode,
  };
  try {
    const created = await printify<{ id: string }>(c.token, "POST", `/shops/${c.shop_id}/orders.json`, {
      external_id: orderId,
      label: `Haggle TV ${orderId.slice(0, 8)}`,
      line_items: lineItems,
      shipping_method: 1,
      send_shipping_notification: false,
      address_to,
    });
    await query(
      "UPDATE orders SET pod_order_id = $2, pod_status = 'pending', pod_error = NULL, pod_checked_at = NOW(), status = 'processing', updated_at = NOW() WHERE id = $1",
      [orderId, created.id]
    );
    await printify(c.token, "POST", `/shops/${c.shop_id}/orders/${created.id}/send_to_production.json`).catch(async (err: Error) => {
      await query("UPDATE orders SET pod_error = $2 WHERE id = $1", [orderId, `In Printify but not sent to production: ${err.message}`.slice(0, 500)]);
      await tellSellerProblem(o.seller_id, orderId, `Printify has the order but couldn't start printing it (${err.message}). Open it in Printify and press Send to production.`);
    });
    return "sent";
  } catch (err) {
    return fail((err as Error).message);
  }
}

async function tellSellerProblem(sellerId: string, orderId: string, msg: string): Promise<void> {
  const s = await query<{ email: string | null }>("SELECT email FROM users WHERE id = $1", [sellerId]);
  if (!s.rows[0]?.email) return;
  const url = `${env.FRONTEND_URL}/studio/print-on-demand`;
  await sendEmail(
    s.rows[0].email,
    "A Haggle TV order didn't reach Printify",
    `<p>Order ${orderId.slice(0, 8)} is paid but couldn't be sent to Printify: ${msg.replace(/[<>&]/g, "")}</p><p>We'll keep retrying. <a href="${url}">Check your Printify connection</a>.</p>`,
    `Order ${orderId.slice(0, 8)} is paid but couldn't be sent to Printify: ${msg}. Check your connection: ${url}`
  ).catch(() => undefined);
}

interface PfOrder {
  id: string;
  status: string;
  external_id?: string;
  shipments?: { carrier: string; number: string; url?: string; delivered_at?: string | null }[];
}

/** Bring one Printify order's status and tracking into the Haggle TV order. */
export async function reconcileOrder(c: PodConnection, pfOrderId: string): Promise<void> {
  const pf = await printify<PfOrder>(c.token, "GET", `/shops/${c.shop_id}/orders/${pfOrderId}.json`);
  const { rows } = await query<{ id: string; status: string; buyer_id: string; tracking_number: string | null }>(
    "SELECT id, status::text AS status, buyer_id, tracking_number FROM orders WHERE pod_order_id = $1 OR id::text = $2",
    [pf.id, pf.external_id ?? ""]
  );
  const o = rows[0];
  if (!o) return;
  const ship = (pf.shipments ?? [])[0];
  const delivered = (pf.shipments ?? []).some((s) => s.delivered_at);
  await query("UPDATE orders SET pod_status = $2, pod_checked_at = NOW() WHERE id = $1", [o.id, pf.status]);
  if (ship && ["paid", "processing"].includes(o.status)) {
    await query(
      `UPDATE orders SET status = 'shipped', shipped_at = COALESCE(shipped_at, NOW()), tracking_number = $2, shipping_carrier = $3,
              tracking_status = COALESCE(tracking_status, 'TRANSIT'), updated_at = NOW()
        WHERE id = $1`,
      [o.id, ship.number, ship.carrier]
    );
    const b = await query<{ email: string | null }>("SELECT email FROM users WHERE id = $1", [o.buyer_id]);
    if (b.rows[0]?.email) {
      const link = ship.url ? ` Track it: ${ship.url}` : "";
      await sendEmail(
        b.rows[0].email,
        "Your Haggle TV order shipped",
        `<p>Your order is on the way with ${ship.carrier.toUpperCase()}, tracking ${ship.number}.${ship.url ? ` <a href="${ship.url}">Track it</a>.` : ""}</p>`,
        `Your order is on the way with ${ship.carrier.toUpperCase()}, tracking ${ship.number}.${link}`
      ).catch(() => undefined);
    }
  }
  if (delivered) {
    await query(
      `UPDATE orders SET status = 'delivered', delivered_at = COALESCE(delivered_at, NOW()), tracking_status = 'DELIVERED', updated_at = NOW()
        WHERE id = $1 AND status IN ('paid','processing','shipped')`,
      [o.id]
    );
  }
  if (pf.status === "canceled" || pf.status === "unfulfillable") {
    await query("UPDATE orders SET pod_error = $2 WHERE id = $1", [o.id, `Printify marked it ${pf.status}; refund the buyer or reorder`]);
  }
}

/**
 * Every few minutes: send paid print-on-demand orders that haven't reached
 * Printify yet (new ones, auctions, offers, earlier failures; backing off),
 * and check open ones in case a webhook was missed.
 */
export async function printifySweep(): Promise<void> {
  const got = await redisClient.set("printify:sweep", "1", "EX", 240, "NX").catch(() => "OK");
  if (got !== "OK") return;
  const due = await query<{ id: string }>(
    `SELECT o.id FROM orders o
      WHERE o.status IN ('paid','processing') AND o.pod_order_id IS NULL AND o.pod_attempts < 8
        AND o.created_at > NOW() - interval '14 days'
        AND (o.pod_checked_at IS NULL OR o.pod_checked_at < NOW() - (power(2, o.pod_attempts) * interval '5 minutes'))
        AND EXISTS (SELECT 1 FROM order_items oi JOIN products p ON p.id = oi.product_id
                     WHERE oi.order_id = o.id AND p.pod_product_id IS NOT NULL)
      ORDER BY o.created_at LIMIT 25`
  );
  for (const r of due.rows) await forwardOrder(r.id).catch((err) => logger.warn({ err, orderId: r.id }, "printify forward failed"));
  const open_ = await query<{ pod_order_id: string; connection_id: string }>(
    `SELECT DISTINCT ON (o.id) o.pod_order_id, p.pod_connection_id AS connection_id
       FROM orders o JOIN order_items oi ON oi.order_id = o.id JOIN products p ON p.id = oi.product_id
      WHERE o.pod_order_id IS NOT NULL AND o.status IN ('processing','shipped')
        AND o.created_at > NOW() - interval '45 days'
        AND (o.pod_checked_at IS NULL OR o.pod_checked_at < NOW() - interval '6 hours')
      LIMIT 25`
  );
  for (const r of open_.rows) {
    const c = await connectionFor({ id: r.connection_id }).catch(() => null);
    if (c) await reconcileOrder(c, r.pod_order_id).catch((err) => logger.warn({ err: (err as Error).message }, "printify reconcile failed"));
  }
}
