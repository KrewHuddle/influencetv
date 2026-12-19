import { Router, type Router as ExpressRouter } from "express";
import { query } from "../config/database";
import { authenticate } from "../middleware/auth";
import { asyncHandler } from "../utils/asyncHandler";
import { ok } from "../utils/response";
import { forbidden, notFound, badRequest } from "../middleware/errorHandler";
import { presignNamedDownload } from "../utils/s3";
import type { AuthedRequest } from "../types";

const router: ExpressRouter = Router();

/** Orders whose digital items the buyer may download. */
const PAID = ["paid", "processing", "shipped", "delivered"];

// GET /api/orders/library — every ebook, audiobook or other download the
// signed-in buyer has paid for, newest first.
router.get(
  "/library",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    const { rows } = await query(
      `SELECT o.id AS "orderId", o.order_number AS "orderNumber", o.created_at AS "boughtAt",
              p.id AS "productId", p.title, p.thumbnail_url AS "thumbnailUrl", p.book_format AS "bookFormat",
              p.digital_file_name AS "fileName", (p.digital_uploaded_at IS NOT NULL) AS "ready",
              b.id AS "bookId", b.title AS "bookTitle", b.author_name AS "authorName", b.cover_url AS "coverUrl"
         FROM orders o
         JOIN order_items oi ON oi.order_id = o.id
         JOIN products p ON p.id = oi.product_id
         LEFT JOIN books b ON b.id = p.book_id
        WHERE o.buyer_id = $1 AND p.is_digital AND o.status::text = ANY($2::text[])
        ORDER BY o.created_at DESC
        LIMIT 200`,
      [req.user!.id, PAID]
    );
    ok(res, { items: rows });
  })
);

// GET /api/orders/:orderId/download[?productId=]  (buyer only) — a fresh
// one-hour link for a digital item in the order; counts the download.
router.get(
  "/:orderId/download",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    const { rows } = await query<{ buyer_id: string; status: string; download_url: string | null }>(
      "SELECT buyer_id, status::text AS status, download_url FROM orders WHERE id=$1",
      [req.params.orderId]
    );
    const order = rows[0];
    if (!order) throw notFound("Order not found");
    if (order.buyer_id !== req.user!.id && req.user!.role !== "super_admin")
      throw forbidden("Not your order");
    if (!PAID.includes(order.status) && !order.download_url) throw badRequest("This order isn't paid");

    const wanted = typeof req.query.productId === "string" ? req.query.productId : null;
    const item = await query<{ product_id: string; file_name: string | null; uploaded: boolean; title: string | null }>(
      `SELECT oi.product_id, p.digital_file_name AS file_name, (p.digital_uploaded_at IS NOT NULL) AS uploaded, p.title
         FROM order_items oi JOIN products p ON p.id = oi.product_id
        WHERE oi.order_id = $1 AND p.is_digital AND ($2::uuid IS NULL OR oi.product_id = $2::uuid)
        ORDER BY oi.created_at LIMIT 1`,
      [req.params.orderId, wanted && /^[0-9a-f-]{36}$/i.test(wanted) ? wanted : null]
    );
    const it = item.rows[0];
    if (!it) throw badRequest("No digital download for this order");

    const downloadUrl = await presignNamedDownload(`digital/${it.product_id}`, it.file_name ?? it.title ?? "download", 3600);
    await query("UPDATE orders SET download_count = download_count + 1 WHERE id=$1", [req.params.orderId]);
    ok(res, { downloadUrl, expiresIn: 3600 });
  })
);

export default router;
