/**
 * Go Live & Sell: where a channel's live feed is also sent (Facebook,
 * YouTube, any RTMP server). The restream manager on the streaming server
 * starts one copy per destination while the channel's stream key is live.
 */
import { Router, type Router as ExpressRouter } from "express";
import { z } from "zod";
import { query } from "../config/database";
import { redisClient } from "../config/redis";
import { env } from "../config/env";
import { authenticate } from "../middleware/auth";
import { requireChannelAccess, type ChannelScopedRequest } from "../middleware/channelAccess";
import { badRequest, notFound } from "../middleware/errorHandler";
import { asyncHandler } from "../utils/asyncHandler";
import { ok } from "../utils/response";
import { validateBody } from "../utils/validate";
import { seal } from "../utils/secretBox";
import { getIo, rooms } from "../sockets";

const router: ExpressRouter = Router();
router.use(authenticate);
const access = requireChannelAccess();

const PRESETS: Record<string, string> = {
  facebook: "rtmps://live-api-s.facebook.com:443/rtmp/",
  youtube: "rtmp://a.rtmp.youtube.com/live2",
};

const rtmpUrl = z
  .string()
  .trim()
  .max(500)
  .regex(/^rtmps?:\/\/[^\s/]+(\/[^\s]*)?$/i, "Use the server address that starts with rtmp:// or rtmps://");

const createSchema = z.object({
  platform: z.enum(["facebook", "youtube", "tiktok", "custom"]),
  label: z.string().trim().min(1).max(100).optional(),
  rtmpUrl: rtmpUrl.optional(),
  streamKey: z.string().trim().min(4).max(500),
  showQr: z.boolean().optional(),
}).strict();

const patchSchema = z.object({
  label: z.string().trim().min(1).max(100).optional(),
  rtmpUrl: rtmpUrl.optional(),
  streamKey: z.string().trim().min(4).max(500).optional(),
  showQr: z.boolean().optional(),
  enabled: z.boolean().optional(),
}).strict();

const LABELS: Record<string, string> = { facebook: "Facebook", youtube: "YouTube", tiktok: "TikTok", custom: "Other" };

// GET /api/restream/channels/:channelId — destinations, live state and the pinned product's link.
router.get(
  "/channels/:channelId",
  access,
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    const ch = req.params.channelId;
    const [dests, chan, pinned] = await Promise.all([
      query<{ id: string; platform: string; label: string; rtmp_url: string; key_last4: string | null; show_qr: boolean; enabled: boolean }>(
        `SELECT id, platform, label, rtmp_url, key_last4, show_qr, enabled
           FROM restream_destinations WHERE channel_id = $1 ORDER BY created_at`,
        [ch]
      ),
      query<{ live_ingest_at: Date | null }>("SELECT live_ingest_at FROM channels WHERE id = $1", [ch]),
      redisClient.get(`pinnedproduct:${ch}`),
    ]);
    const states = dests.rows.length
      ? await redisClient.mget(...dests.rows.map((d) => `restream:status:${d.id}`))
      : [];
    const product = pinned ? (JSON.parse(pinned) as { productId: string; title: string; price: number }) : null;
    ok(res, {
      live: Boolean(chan.rows[0]?.live_ingest_at),
      liveSince: chan.rows[0]?.live_ingest_at ?? null,
      destinations: dests.rows.map((d, i) => ({
        ...d,
        status: states[i] ? JSON.parse(states[i]!) : { state: "off" },
      })),
      pinned: product
        ? { ...product, buyUrl: `${env.FRONTEND_URL}/shop/product/${product.productId}?c=${ch}&src=live` }
        : null,
    });
  })
);

// POST /api/restream/channels/:channelId/destinations
router.post(
  "/channels/:channelId/destinations",
  access,
  validateBody(createSchema),
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    const b = req.body as z.infer<typeof createSchema>;
    const url = b.rtmpUrl ?? PRESETS[b.platform];
    if (!url) throw badRequest("Enter the server address (rtmp:// or rtmps://)", "NO_URL");
    const count = await query("SELECT 1 FROM restream_destinations WHERE channel_id = $1", [req.params.channelId]);
    if ((count.rowCount ?? 0) >= 5) throw badRequest("A channel can send to 5 places at most", "TOO_MANY");
    const { rows } = await query<{ id: string }>(
      `INSERT INTO restream_destinations
         (channel_id, platform, label, rtmp_url, stream_key_enc, key_last4, show_qr, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [
        req.params.channelId,
        b.platform,
        b.label ?? LABELS[b.platform],
        url,
        seal(b.streamKey),
        b.streamKey.slice(-4),
        // TikTok strikes streams that show QR codes, so it never gets one.
        b.platform === "tiktok" ? false : b.showQr ?? true,
        req.user!.id,
      ]
    );
    ok(res, { id: rows[0].id }, 201);
  })
);

// PATCH /api/restream/channels/:channelId/destinations/:id
router.patch(
  "/channels/:channelId/destinations/:id",
  access,
  validateBody(patchSchema),
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    const b = req.body as z.infer<typeof patchSchema>;
    const { rows } = await query<{ platform: string }>(
      "SELECT platform FROM restream_destinations WHERE id = $1 AND channel_id = $2",
      [req.params.id, req.params.channelId]
    );
    if (!rows[0]) throw notFound("Destination not found");
    await query(
      `UPDATE restream_destinations SET
         label = COALESCE($2, label),
         rtmp_url = COALESCE($3, rtmp_url),
         stream_key_enc = COALESCE($4, stream_key_enc),
         key_last4 = COALESCE($5, key_last4),
         show_qr = CASE WHEN platform = 'tiktok' THEN FALSE ELSE COALESCE($6, show_qr) END,
         enabled = COALESCE($7, enabled)
       WHERE id = $1`,
      [
        req.params.id,
        b.label ?? null,
        b.rtmpUrl ?? null,
        b.streamKey ? seal(b.streamKey) : null,
        b.streamKey ? b.streamKey.slice(-4) : null,
        b.showQr ?? null,
        b.enabled ?? null,
      ]
    );
    ok(res, { updated: true });
  })
);

// DELETE /api/restream/channels/:channelId/destinations/:id
router.delete(
  "/channels/:channelId/destinations/:id",
  access,
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    const r = await query("DELETE FROM restream_destinations WHERE id = $1 AND channel_id = $2", [
      req.params.id,
      req.params.channelId,
    ]);
    if (!r.rowCount) throw notFound("Destination not found");
    ok(res, { deleted: true });
  })
);

// GET /api/restream/channels/:channelId/products — what the host can pin.
router.get(
  "/channels/:channelId/products",
  access,
  asyncHandler(async (_req, res) => {
    const { rows } = await query(
      `SELECT id, title, base_price_cents, thumbnail_url FROM products
        WHERE status = 'approved' ORDER BY title LIMIT 200`
    );
    ok(res, { products: rows });
  })
);

const PIN_TTL = 6 * 60 * 60;

// POST /api/restream/channels/:channelId/pin {productId} — show it on every screen.
router.post(
  "/channels/:channelId/pin",
  access,
  validateBody(z.object({ productId: z.string().uuid() }).strict()),
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    const ch = req.params.channelId;
    const { rows } = await query<{
      id: string; title: string; base_price_cents: number; compare_at_price_cents: number | null;
      thumbnail_url: string | null; inventory_count: number;
    }>(
      `SELECT id, title, base_price_cents, compare_at_price_cents, thumbnail_url, inventory_count
         FROM products WHERE id = $1 AND status = 'approved'`,
      [(req.body as { productId: string }).productId]
    );
    const p = rows[0];
    if (!p) throw notFound("Product not found");
    const payload = {
      productId: p.id, title: p.title, price: p.base_price_cents, compareAtPrice: p.compare_at_price_cents,
      thumbnail: p.thumbnail_url, inventory: p.inventory_count, liveShopId: null,
    };
    await redisClient.set(`pinnedproduct:${ch}`, JSON.stringify(payload), "EX", PIN_TTL);
    try {
      getIo().to(rooms.channel(ch)).emit("product-pinned", payload);
    } catch { /* socket optional */ }
    ok(res, { pinned: true, buyUrl: `${env.FRONTEND_URL}/shop/product/${p.id}?c=${ch}&src=live` });
  })
);

// POST /api/restream/channels/:channelId/unpin
router.post(
  "/channels/:channelId/unpin",
  access,
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    await redisClient.del(`pinnedproduct:${req.params.channelId}`);
    try {
      getIo().to(rooms.channel(req.params.channelId)).emit("product-unpinned", {});
    } catch { /* socket optional */ }
    ok(res, { unpinned: true });
  })
);

export default router;
