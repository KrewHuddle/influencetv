import { getChannelAccess } from "../middleware/channelAccess";
import { Router, type Router as ExpressRouter } from "express";
import { query, transaction } from "../config/database";
import { authenticate, authenticateOrKey, optionalAuth } from "../middleware/auth";
import { lockedFor } from "../services/transit";
import { artUpload, imageFromRequest, storeArt } from "../services/artStorage";
import { asyncHandler } from "../utils/asyncHandler";
import { ok } from "../utils/response";
import { badRequest, forbidden, notFound } from "../middleware/errorHandler";
import type { AuthedRequest } from "../types";
import { factoryVideoAllowed } from "../services/factory/distribution";

const router: ExpressRouter = Router();

async function loadOwned(videoId: string, req: AuthedRequest) {
  const { rows } = await query<{
    creator_id: string;
    status: string;
  }>("SELECT creator_id, status FROM videos WHERE id=$1", [videoId]);
  const video = rows[0];
  if (!video) throw notFound("Video not found");
  if (video.creator_id !== req.user!.id && req.user!.role !== "super_admin") {
    throw forbidden("Not the owner");
  }
  return video;
}

async function isScheduledOrPlaying(videoId: string): Promise<boolean> {
  const r = await query(
    "SELECT 1 FROM schedule WHERE video_id=$1 AND end_time > NOW() LIMIT 1",
    [videoId]
  );
  return (r.rowCount ?? 0) > 0;
}

// POST /api/videos/:videoId/thumbnail (owner or admin) — a custom thumbnail:
// a JPG/PNG/WebP up to 10 MB (multipart field "image") or { url }. It stays
// put when the video is (re)processed.
router.post(
  "/:videoId/thumbnail",
  authenticateOrKey,
  artUpload.single("image"),
  asyncHandler(async (req: AuthedRequest, res) => {
    await loadOwned(req.params.videoId, req);
    const { bytes, type } = await imageFromRequest(req);
    const url = await storeArt(`thumbnails/custom/${req.params.videoId}`, bytes, type);
    await query(
      "UPDATE videos SET thumbnail_url = $1, thumbnail_custom = TRUE, updated_at = NOW() WHERE id = $2",
      [url, req.params.videoId]
    );
    ok(res, { thumbnailUrl: url }, 201);
  })
);

// PATCH /api/videos/:videoId (owner or admin)
router.patch(
  "/:videoId",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    await loadOwned(req.params.videoId, req);
    const { title, description, rating, tags, isPatronExclusive, patronTierId } =
      req.body as {
        title?: string;
        description?: string;
        rating?: string;
        tags?: string[];
        isPatronExclusive?: boolean;
        patronTierId?: string | null;
      };
    // Wording can change any time. Who may watch it cannot change while it is on the schedule.
    if ((isPatronExclusive !== undefined || patronTierId !== undefined) && (await isScheduledOrPlaying(req.params.videoId))) {
      throw badRequest("Can\u2019t change who can watch a video while it is scheduled", "VIDEO_SCHEDULED");
    }
    const { rows } = await query(
      `UPDATE videos SET
         title = COALESCE($1, title),
         description = COALESCE($2, description),
         rating = COALESCE($3, rating)::content_rating,
         tags = COALESCE($4, tags),
         is_patron_exclusive = COALESCE($5, is_patron_exclusive),
         patron_tier_id = COALESCE($6, patron_tier_id),
         updated_at = NOW()
       WHERE id=$7
       RETURNING id, title, description, rating, tags, is_patron_exclusive, patron_tier_id, status`,
      [
        title ?? null, description ?? null, rating ?? null, tags ?? null,
        isPatronExclusive ?? null, patronTierId ?? null, req.params.videoId,
      ]
    );
    // A new title also shows on airings that have not started yet.
    if (typeof title === "string" && title.trim()) {
      await query("UPDATE schedule SET title = $1 WHERE video_id = $2 AND start_time > NOW()", [title, req.params.videoId]);
    }
    ok(res, { video: rows[0] });
  })
);

// DELETE /api/videos/:videoId (soft delete → rejected)
router.delete(
  "/:videoId",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    await loadOwned(req.params.videoId, req);
    if (await isScheduledOrPlaying(req.params.videoId)) {
      throw badRequest("Cannot delete a scheduled/playing video", "VIDEO_SCHEDULED");
    }
    await query(
      "UPDATE videos SET status='rejected', rejection_reason='deleted by owner', updated_at=NOW() WHERE id=$1",
      [req.params.videoId]
    );
    ok(res, { success: true });
  })
);

// PATCH /api/videos/:videoId/products — set in-video product tags.
router.patch(
  "/:videoId/products",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    // The uploader, network staff, or the team of the video's channel.
    const ch = await query<{ creator_id: string; channel_id: string | null }>("SELECT creator_id, channel_id FROM videos WHERE id=$1", [req.params.videoId]);
    if (!ch.rows[0]) throw notFound("Video not found");
    if (ch.rows[0].creator_id !== req.user!.id && !(ch.rows[0].channel_id && (await getChannelAccess(req.user!, ch.rows[0].channel_id)))) {
      await loadOwned(req.params.videoId, req);
    }
    const { products } = req.body as {
      products: Array<{ productId: string; timestampSeconds: number; isFeatured?: boolean }>;
    };
    if (!Array.isArray(products)) throw badRequest("products array required");
    await transaction(async (c) => {
      await c.query("DELETE FROM video_products WHERE video_id=$1", [req.params.videoId]);
      for (const p of products) {
        await c.query(
          `INSERT INTO video_products (video_id, product_id, timestamp_seconds, is_featured)
           VALUES ($1,$2,$3,$4)`,
          [req.params.videoId, p.productId, p.timestampSeconds, p.isFeatured ?? false]
        );
      }
    });
    ok(res, { success: true, count: products.length });
  })
);

// GET /api/videos/:videoId (public) — single ready video for the watch page.
// Also increments view_count (previously never tracked).
/**
 * Where a video sits in a published show: the show, its season and number,
 * and the episodes either side (so the player can offer "Next episode").
 */
async function episodeInfo(videoId: string) {
  const { rows } = await query<{
    show_id: string; show_title: string; show_slug: string; season_id: string | null;
    season_number: number | null; season_title: string | null; episode_number: number | null;
  }>(
    `SELECT s.id AS show_id, s.title AS show_title, s.slug AS show_slug, v.season_id,
            se.number AS season_number, se.title AS season_title, v.episode_number
       FROM videos v JOIN shows s ON s.id = v.show_id
       LEFT JOIN show_seasons se ON se.id = v.season_id
      WHERE v.id = $1 AND s.status = 'published'`,
    [videoId]
  );
  const e = rows[0];
  if (!e) return null;
  // The whole show in viewing order: seasons by number (no season last), then episode.
  const order = await query<{ id: string; title: string | null; thumbnail_url: string | null; duration_seconds: number | null; season_number: number | null; episode_number: number | null }>(
    `SELECT v.id, v.title, v.thumbnail_url, v.duration_seconds, se.number AS season_number, v.episode_number
       FROM videos v LEFT JOIN show_seasons se ON se.id = v.season_id
      WHERE v.show_id = $1 AND v.status = 'ready'
      ORDER BY se.number NULLS LAST, v.episode_number NULLS LAST, v.created_at`,
    [e.show_id]
  );
  const i = order.rows.findIndex((r) => r.id === videoId);
  return {
    showId: e.show_id,
    showTitle: e.show_title,
    showSlug: e.show_slug,
    seasonNumber: e.season_number,
    seasonTitle: e.season_title,
    episodeNumber: e.episode_number,
    previous: i > 0 ? order.rows[i - 1] : null,
    next: i >= 0 && i < order.rows.length - 1 ? order.rows[i + 1] : null,
    // This episode's season (or the episodes without one), for the side list.
    season: order.rows.filter((r) => r.season_number === e.season_number),
  };
}

router.get(
  "/:videoId",
  optionalAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const { rows } = await query(
      `SELECT v.id, v.title, v.description, v.hls_url, v.thumbnail_url,
              v.duration_seconds, v.view_count, v.like_count, v.genre, v.type,
              v.youtube_video_id, v.youtube_channel_title,
              v.is_premium, v.is_patron_exclusive, v.patron_tier_id,
              v.published_at, v.created_at,
              u.id AS creator_id, u.display_name AS creator_name,
              u.username AS creator_username, u.avatar_url AS creator_avatar
       FROM videos v JOIN users u ON u.id = v.creator_id
       WHERE v.id = $1 AND v.status = 'ready' AND ${factoryVideoAllowed("influence_tv")}`,
      [req.params.videoId]
    );
    const video = rows[0];
    if (!video) throw notFound("Video not found");
    video.episode = await episodeInfo(req.params.videoId);
    // A Transit TV episode past the show's free ones: no stream until unlocked.
    const gate = (await lockedFor(req.user?.id ?? null, [video.id])).get(video.id);
    video.locked = !!gate;
    video.coin_price = gate?.coinPrice ?? null;
    if (gate) {
      video.hls_url = null;
      video.youtube_video_id = null;
    }
    // Fire-and-forget view count bump (never blocks the response).
    void query("UPDATE videos SET view_count = view_count + 1 WHERE id = $1", [
      req.params.videoId,
    ]).catch(() => undefined);
    ok(res, { video });
  })
);

// GET /api/videos/:videoId/products (public) — tagged products for playback.
router.get(
  "/:videoId/products",
  asyncHandler(async (req, res) => {
    const { rows } = await query(
      `SELECT vp.product_id, vp.timestamp_seconds, vp.is_featured,
              p.title, p.thumbnail_url, p.base_price_cents
       FROM video_products vp JOIN products p ON p.id=vp.product_id
       WHERE vp.video_id=$1 ORDER BY vp.timestamp_seconds ASC`,
      [req.params.videoId]
    );
    ok(res, { products: rows });
  })
);

export default router;
