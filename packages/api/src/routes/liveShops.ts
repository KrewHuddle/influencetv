import { Router, type Router as ExpressRouter } from "express";
import { query } from "../config/database";
import { redisClient } from "../config/redis";
import { scheduleFlashSale } from "../config/queue";
import { authenticate, optionalAuth } from "../middleware/auth";
import { notifyFollowersLive } from "../services/sellerFollows";
import { payoutsNeeded, networkKeepsAll, sellerPayoutsReady } from "../services/sellerPayouts";
import { SHOW_HOLD_MINUTES, attachLiveShop, canSellLiveOn, isApprovedSeller, isHaggleChannel, sessionHeldBy, showInWindow } from "../services/haggleTv";
import { requireRole } from "../middleware/requireRole";
import { asyncHandler } from "../utils/asyncHandler";
import { ok } from "../utils/response";
import { badRequest, forbidden, notFound } from "../middleware/errorHandler";
import { getIo, rooms } from "../sockets";
import { parseShowShipping } from "./shop";
import type { AuthedRequest } from "../types";
import { upcomingEvents } from "./events";


const router: ExpressRouter = Router();
const hostRoles = requireRole("seller", "creator", "super_admin");
// A pinned product stays up until it's unpinned or the show ends.
const PIN_TTL = 6 * 60 * 60;

async function loadHost(id: string): Promise<{ host_id: string; channel_id: string | null } | null> {
  const { rows } = await query<{ host_id: string; channel_id: string | null }>(
    "SELECT host_id, channel_id FROM live_shops WHERE id=$1",
    [id]
  );
  return rows[0] ?? null;
}

// POST /api/live-shops
router.post(
  "/live-shops",
  authenticate,
  hostRoles,
  asyncHandler(async (req: AuthedRequest, res) => {
    const { channelId, title, startsAt, shippingMode, description } = req.body as {
      channelId?: string; title: string; startsAt?: string; shippingMode?: string; shippingCapCents?: number; description?: string;
    };
    if (startsAt && Number.isNaN(Date.parse(startsAt))) throw badRequest("Pick a date and time");
    if (!title) throw badRequest("title required");
    if (channelId) {
      if (!/^[0-9a-f-]{36}$/i.test(channelId)) throw notFound("Channel not found");
      const later = startsAt ? Date.parse(startsAt) > Date.now() + 5 * 60_000 : false;
      if (later && (await isHaggleChannel(channelId))) {
        // Booking a Haggle TV show ahead: approved sellers, one show per hour slot.
        if (req.user!.role !== "super_admin" && !(await isApprovedSeller(req.user!.id))) {
          throw forbidden("Only approved sellers can book Haggle TV shows");
        }
        const at = new Date(startsAt!);
        const clash = await showInWindow(
          req.user!.id,
          new Date(+at - (SHOW_HOLD_MINUTES - 1) * 60_000),
          new Date(+at + SHOW_HOLD_MINUTES * 60_000)
        );
        if (clash) {
          throw badRequest(
            `${clash.seller_name ?? "Another seller"} has Haggle TV booked at ${new Date(clash.starts_at).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" })}. Pick a time at least an hour away.`,
            "SHOW_BOOKED"
          );
        }
      } else {
        const can = await canSellLiveOn(req.user!, channelId);
        if (!can.ok) throw forbidden(can.message);
      }
    }
    // Shipping for this show; left out, the seller's default applies.
    const ship = shippingMode ? parseShowShipping({ mode: shippingMode, capCents: req.body.shippingCapCents }) : null;
    const { rows } = await query<{ id: string }>(
      `INSERT INTO live_shops (channel_id, host_id, title, starts_at, shipping_mode, shipping_cap_cents, description)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [channelId ?? null, req.user!.id, String(title).slice(0, 255), startsAt ?? null, ship?.mode ?? null, ship?.capCents ?? null,
       description ? String(description).slice(0, 500) : null]
    );
    ok(res, { liveShopId: rows[0].id }, 201);
  })
);

// POST /api/live-shops/:id/start
router.post(
  "/live-shops/:id/start",
  authenticate,
  hostRoles,
  asyncHandler(async (req: AuthedRequest, res) => {
    const shop = await loadHost(req.params.id);
    if (!shop) throw notFound("Live shop not found");
    if (shop.host_id !== req.user!.id && req.user!.role !== "super_admin") throw forbidden("Not host");
    if (shop.channel_id) {
      const can = await canSellLiveOn(req.user!, shop.channel_id);
      if (!can.ok) throw forbidden(can.message);
      if (await isHaggleChannel(shop.channel_id)) {
        const s = await sessionHeldBy(shop.host_id);
        if (s) await attachLiveShop(s.id, req.params.id);
      }
    }
    await query("UPDATE live_shops SET status='live', starts_at=COALESCE(starts_at, NOW()) WHERE id=$1", [req.params.id]);
    void notifyFollowersLive(req.params.id).catch(() => undefined);
    if (shop.channel_id) {
      await redisClient.set(`liveshop:active:${shop.channel_id}`, req.params.id, "EX", 7200);
      try {
        getIo().to(rooms.channel(shop.channel_id)).emit("live-shop-started", { liveShopId: req.params.id });
      } catch { /* socket optional */ }
    }
    ok(res, { success: true });
  })
);

// POST /api/live-shops/:id/end
router.post(
  "/live-shops/:id/end",
  authenticate,
  hostRoles,
  asyncHandler(async (req: AuthedRequest, res) => {
    const shop = await loadHost(req.params.id);
    if (!shop) throw notFound("Live shop not found");
    if (shop.host_id !== req.user!.id && req.user!.role !== "super_admin") throw forbidden("Not host");
    await query("UPDATE live_shops SET status='ended', ended_at=NOW() WHERE id=$1", [req.params.id]);
    if (shop.channel_id) {
      await redisClient.del(`liveshop:active:${shop.channel_id}`);
      await redisClient.del(`pinnedproduct:${shop.channel_id}`);
      try {
        getIo().to(rooms.channel(shop.channel_id)).emit("live-shop-ended", { liveShopId: req.params.id });
      } catch { /* socket optional */ }
    }
    ok(res, { success: true });
  })
);

// POST /api/live-shops/:id/pin-product
router.post(
  "/live-shops/:id/pin-product",
  authenticate,
  hostRoles,
  asyncHandler(async (req: AuthedRequest, res) => {
    const shop = await loadHost(req.params.id);
    if (!shop) throw notFound("Live shop not found");
    if (shop.host_id !== req.user!.id && req.user!.role !== "super_admin") throw forbidden("Not host");
    if (!shop.channel_id) throw badRequest("Live shop has no channel");

    const { productId } = req.body as { productId: string; variantId?: string };
    const { rows } = await query<{
      id: string; title: string; base_price_cents: number;
      compare_at_price_cents: number | null; thumbnail_url: string | null; inventory_count: number;
    }>(
      "SELECT id, title, base_price_cents, compare_at_price_cents, thumbnail_url, inventory_count FROM products WHERE id=$1",
      [productId]
    );
    const product = rows[0];
    if (!product) throw notFound("Product not found");

    const payload = {
      productId: product.id,
      title: product.title,
      price: product.base_price_cents,
      compareAtPrice: product.compare_at_price_cents,
      thumbnail: product.thumbnail_url,
      inventory: product.inventory_count,
      liveShopId: req.params.id,
    };
    await redisClient.set(`pinnedproduct:${shop.channel_id}`, JSON.stringify(payload), "EX", PIN_TTL);
    try {
      getIo().to(rooms.channel(shop.channel_id)).emit("product-pinned", payload);
    } catch { /* socket optional */ }
    ok(res, { pinned: true });
  })
);

// POST /api/live-shops/:id/unpin
router.post(
  "/live-shops/:id/unpin",
  authenticate,
  hostRoles,
  asyncHandler(async (req: AuthedRequest, res) => {
    const shop = await loadHost(req.params.id);
    if (!shop) throw notFound("Live shop not found");
    if (shop.channel_id) {
      await redisClient.del(`pinnedproduct:${shop.channel_id}`);
      try {
        getIo().to(rooms.channel(shop.channel_id)).emit("product-unpinned", {});
      } catch { /* socket optional */ }
    }
    ok(res, { unpinned: true });
  })
);

// GET /api/live-shops/mine — the caller's scheduled and live shows.
router.get(
  "/live-shops/mine",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    const { rows } = await query(
      `SELECT l.id, l.title, l.description, l.starts_at, l.status, l.channel_id, c.name AS channel_name
         FROM live_shops l LEFT JOIN channels c ON c.id = l.channel_id
        WHERE l.host_id = $1 AND l.status IN ('scheduled','live')
          AND (l.status = 'live' OR l.starts_at IS NULL OR l.starts_at > NOW() - interval '6 hours')
        ORDER BY l.starts_at ASC NULLS LAST LIMIT 50`,
      [req.user!.id]
    );
    ok(res, { shows: rows });
  })
);

// DELETE /api/live-shops/:id — cancel a scheduled show.
router.delete(
  "/live-shops/:id",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    const shop = await loadHost(req.params.id);
    if (!shop) throw notFound("Show not found");
    if (shop.host_id !== req.user!.id && req.user!.role !== "super_admin") throw forbidden("Not your show");
    await query("UPDATE live_shops SET status='cancelled' WHERE id=$1 AND status='scheduled'", [req.params.id]);
    ok(res, { cancelled: true });
  })
);

// GET /api/shop/shows — live now and upcoming shows (public), with follow state.
router.get(
  "/shop/shows",
  optionalAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const { rows } = await query(
      `SELECT l.id, l.title, l.description, l.starts_at, l.status, l.host_id AS seller_id,
              COALESCE(u.display_name, u.username) AS seller_name, u.avatar_url,
              c.slug AS channel_slug, c.name AS channel_name,
              (SELECT COUNT(*)::int FROM seller_follows f WHERE f.seller_id = l.host_id) AS followers,
              ${req.user ? "EXISTS (SELECT 1 FROM seller_follows f WHERE f.seller_id = l.host_id AND f.follower_id = $1)" : "FALSE"} AS following
         FROM live_shops l JOIN users u ON u.id = l.host_id LEFT JOIN channels c ON c.id = l.channel_id
        WHERE l.status = 'live'
           OR (l.status = 'scheduled' AND l.starts_at > NOW() - interval '30 minutes' AND l.starts_at < NOW() + interval '30 days')
        ORDER BY (l.status = 'live') DESC, l.starts_at ASC NULLS LAST
        LIMIT 100`,
      req.user ? [req.user.id] : []
    );
    // Replays of shows from the last 30 days, once processed.
    const replays = await query(
      `SELECT l.id, l.title, l.ended_at, l.host_id AS seller_id, COALESCE(u.display_name, u.username) AS seller_name,
              v.id AS video_id, v.thumbnail_url
         FROM live_shops l JOIN users u ON u.id = l.host_id JOIN videos v ON v.id = l.replay_video_id
        WHERE l.status = 'ended' AND v.status = 'ready' AND l.ended_at > NOW() - interval '30 days'
        ORDER BY l.ended_at DESC LIMIT 24`
    );
    // Seller ratings, for the cards.
    const ids = [...new Set(rows.map((r) => r.seller_id as string))];
    const ratings = ids.length
      ? await query<{ seller_id: string; avg: string; n: number }>(
          "SELECT seller_id, ROUND(AVG(stars)::numeric,1)::text AS avg, COUNT(*)::int AS n FROM seller_ratings WHERE seller_id = ANY($1::uuid[]) GROUP BY seller_id",
          [ids]
        )
      : { rows: [] as Array<{ seller_id: string; avg: string; n: number }> };
    const rate = new Map(ratings.rows.map((r) => [r.seller_id, { rating: Number(r.avg), ratings: r.n }]));
    const withRating = rows.map((r: Record<string, unknown>) => ({ ...r, ...(rate.get(r.seller_id as string) ?? { rating: null, ratings: 0 }) }) as Record<string, unknown>);
    ok(res, {
      live: withRating.filter((r) => r.status === "live"),
      upcoming: withRating.filter((r) => r.status === "scheduled"),
      replays: replays.rows,
    });
  })
);

// GET /api/shop/home-promo — Haggle TV on the home pages: live auctions and
// shows now, the next shows, and featured sellers. Public, cached briefly.
router.get(
  "/shop/home-promo",
  asyncHandler(async (_req, res) => {
    const [live, upcoming, sellers, auctions] = await Promise.all([
      query(
        `SELECT l.id, l.title, COALESCE(u.display_name, u.username) AS seller_name, l.host_id AS seller_id,
                c.slug AS channel_slug, c.name AS channel_name,
                a.id AS auction_id, a.title AS auction_title, p.thumbnail_url AS auction_image
           FROM live_shops l JOIN users u ON u.id = l.host_id LEFT JOIN channels c ON c.id = l.channel_id
           LEFT JOIN LATERAL (SELECT * FROM haggle_auctions ha WHERE ha.live_shop_id = l.id AND ha.status = 'live'
                               ORDER BY ha.started_at DESC LIMIT 1) a ON TRUE
           LEFT JOIN products p ON p.id = a.product_id
          WHERE l.status = 'live' AND c.slug IS NOT NULL
          ORDER BY l.starts_at DESC NULLS LAST LIMIT 6`
      ),
      query(
        `SELECT l.id, l.title, l.starts_at, COALESCE(u.display_name, u.username) AS seller_name, l.host_id AS seller_id, u.avatar_url,
                (SELECT p.thumbnail_url FROM haggle_auctions ha JOIN products p ON p.id = ha.product_id
                  WHERE ha.live_shop_id = l.id ORDER BY ha.created_at LIMIT 1) AS image,
                (SELECT COUNT(*)::int FROM haggle_auctions ha WHERE ha.live_shop_id = l.id) AS items
           FROM live_shops l JOIN users u ON u.id = l.host_id
          WHERE l.status = 'scheduled' AND l.starts_at > NOW() AND l.starts_at < NOW() + interval '14 days'
          ORDER BY l.starts_at ASC LIMIT 8`
      ),
      // Sellers with things for sale, most followed and best rated first.
      query(
        `SELECT u.id, COALESCE(u.display_name, u.username) AS name, u.avatar_url,
                (SELECT thumbnail_url FROM products p WHERE p.seller_id = u.id AND p.status='approved' AND p.thumbnail_url IS NOT NULL
                  ORDER BY p.created_at DESC LIMIT 1) AS image,
                (SELECT COUNT(*)::int FROM seller_follows f WHERE f.seller_id = u.id) AS followers,
                (SELECT ROUND(AVG(stars)::numeric,1)::float FROM seller_ratings r WHERE r.seller_id = u.id) AS rating
           FROM users u
          WHERE EXISTS (SELECT 1 FROM products p WHERE p.seller_id = u.id AND p.status = 'approved' AND p.kind <> 'affiliate')
            AND COALESCE(u.seller_status, 'approved') <> 'suspended'
          ORDER BY followers DESC, rating DESC NULLS LAST, u.created_at DESC
          LIMIT 8`
      ),
      // Auctions running on a channel outside a scheduled show (Go Live & Sell).
      query(
        `SELECT a.id AS auction_id, a.title AS auction_title, p.thumbnail_url AS auction_image, c.slug AS channel_slug,
                c.name AS channel_name, COALESCE(u.display_name, u.username) AS seller_name, a.seller_id
           FROM haggle_auctions a JOIN channels c ON c.id = a.channel_id JOIN products p ON p.id = a.product_id
           JOIN users u ON u.id = a.seller_id
          WHERE a.status = 'live' AND a.live_shop_id IS NULL
          ORDER BY a.started_at DESC LIMIT 6`
      ),
    ]);
    res.set("Cache-Control", "public, max-age=30");
    const liveNow = [
      ...live.rows,
      ...auctions.rows.map((a) => ({ id: `auction-${a.auction_id}`, title: null, ...a })),
    ].slice(0, 8);
    // Launch nights and other events: live first, then soonest.
    const events = await upcomingEvents(8).catch(() => []);
    events.sort((a, b) => (a.phase === "live" ? 0 : 1) - (b.phase === "live" ? 0 : 1));
    ok(res, { live: liveNow, upcoming: upcoming.rows, sellers: sellers.rows, events });
  })
);

// GET/POST/DELETE /api/shop/sellers/:sellerId/follow
router.get(
  "/shop/sellers/:sellerId/follow",
  optionalAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!/^[0-9a-f-]{36}$/i.test(req.params.sellerId)) throw notFound("Seller not found");
    const { rows } = await query<{ n: number; me: boolean }>(
      `SELECT COUNT(*)::int AS n, COALESCE(BOOL_OR(follower_id = $2), FALSE) AS me FROM seller_follows WHERE seller_id = $1`,
      [req.params.sellerId, req.user?.id ?? null]
    );
    ok(res, { followers: rows[0]?.n ?? 0, following: Boolean(rows[0]?.me) });
  })
);
router.post(
  "/shop/sellers/:sellerId/follow",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!/^[0-9a-f-]{36}$/i.test(req.params.sellerId)) throw notFound("Seller not found");
    if (req.params.sellerId === req.user!.id) throw badRequest("That's you");
    await query(
      "INSERT INTO seller_follows (follower_id, seller_id) SELECT $1, id FROM users WHERE id = $2 ON CONFLICT DO NOTHING",
      [req.user!.id, req.params.sellerId]
    );
    ok(res, { following: true });
  })
);
router.delete(
  "/shop/sellers/:sellerId/follow",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    await query("DELETE FROM seller_follows WHERE follower_id=$1 AND seller_id=$2", [req.user!.id, req.params.sellerId]);
    ok(res, { following: false });
  })
);

// GET /api/channels/:channelId/pinned-product (public)
router.get(
  "/channels/:channelId/pinned-product",
  asyncHandler(async (req, res) => {
    const cached = await redisClient.get(`pinnedproduct:${req.params.channelId}`);
    ok(res, { product: cached ? JSON.parse(cached) : null });
  })
);

// ─────────────────────── flash sales ───────────────────────

// POST /api/flash-sales
router.post(
  "/flash-sales",
  authenticate,
  hostRoles,
  asyncHandler(async (req: AuthedRequest, res) => {
    const { productId, liveShopId, salePriceCents, startsAt, endsAt, maxUnits, channelId } =
      req.body as {
        productId: string; liveShopId?: string; salePriceCents: number;
        startsAt: string; endsAt: string; maxUnits?: number; channelId?: string;
      };
    if (!productId || !salePriceCents || !startsAt || !endsAt) {
      throw badRequest("productId, salePriceCents, startsAt, endsAt required");
    }
    const product = await query<{ base_price_cents: number; channel_id: string | null; seller_id: string }>(
      `SELECT p.base_price_cents, p.seller_id,
              (SELECT channel_id FROM live_shops WHERE id=$2) AS channel_id
       FROM products p WHERE p.id=$1`,
      [productId, liveShopId ?? null]
    );
    if (!product.rows[0]) throw notFound("Product not found");
    if (product.rows[0].seller_id !== req.user!.id && req.user!.role !== "super_admin") throw forbidden("Put your own products on sale");
    if (!(await sellerPayoutsReady(product.rows[0].seller_id)) && !(await networkKeepsAll(product.rows[0].seller_id))) {
      throw payoutsNeeded();
    }
    // Without a live shop, the channel the seller is live on.
    if (!product.rows[0].channel_id && channelId && /^[0-9a-f-]{36}$/i.test(channelId)) {
      const can = await canSellLiveOn(req.user!, channelId);
      if (!can.ok) throw forbidden(can.message);
      product.rows[0].channel_id = channelId;
    }
    if (salePriceCents >= product.rows[0].base_price_cents) {
      throw badRequest("Sale price must be below base price");
    }
    const start = new Date(startsAt).getTime();
    const end = new Date(endsAt).getTime();
    if (end - start > 60 * 60 * 1000) throw badRequest("Flash sale max duration is 60 minutes");

    const { rows } = await query<{ id: string }>(
      `INSERT INTO flash_sales (product_id, live_shop_id, sale_price_cents, starts_at, ends_at, max_units)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [productId, liveShopId ?? null, salePriceCents, startsAt, endsAt, maxUnits ?? null]
    );
    await scheduleFlashSale(
      rows[0].id,
      product.rows[0].channel_id,
      start - Date.now(),
      end - Date.now()
    );
    ok(res, { flashSaleId: rows[0].id }, 201);
  })
);

// GET /api/channels/:channelId/flash-sale (public)
router.get(
  "/channels/:channelId/flash-sale",
  asyncHandler(async (req, res) => {
    const saleId = await redisClient.get(`flashsale:active:${req.params.channelId}`);
    if (!saleId) {
      ok(res, { sale: null });
      return;
    }
    const { rows } = await query(
      `SELECT f.id, f.product_id, f.sale_price_cents, f.starts_at, f.ends_at, f.max_units,
              p.title, p.thumbnail_url, p.base_price_cents
         FROM flash_sales f JOIN products p ON p.id = f.product_id WHERE f.id=$1 AND f.is_active`,
      [saleId]
    );
    const unitsRemaining = await redisClient.get(`flashsale:inventory:${saleId}`);
    ok(res, {
      sale: rows[0] ?? null,
      unitsRemaining: unitsRemaining != null ? Number(unitsRemaining) : null,
    });
  })
);

export default router;
