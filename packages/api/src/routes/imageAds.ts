import { Router, type Router as ExpressRouter } from "express";
import multer from "multer";
import { z } from "zod";
import { query } from "../config/database";
import { env } from "../config/env";
import { authenticate } from "../middleware/auth";
import { requireRole } from "../middleware/requireRole";
import { isUuid } from "../middleware/channelAccess";
import { badRequest, notFound } from "../middleware/errorHandler";
import { asyncHandler } from "../utils/asyncHandler";
import { ok } from "../utils/response";
import { validateBody } from "../utils/validate";
import { ART_TYPES, storeArt } from "../services/artStorage";
import { MAX_BYTES, PLACEMENTS, SIZES, checkImage, clickAd, pickAd, type Placement } from "../services/imageAds";
import type { AuthedRequest } from "../types";

// /api/image-ads — banners and sponsor logos on the website.

const router: ExpressRouter = Router();

// GET /api/image-ads/serve?placement=&channel=<slug> — the ad for one spot (or null).
router.get(
  "/serve",
  asyncHandler(async (req, res) => {
    const placement = String(req.query.placement ?? "") as Placement;
    if (!PLACEMENTS.includes(placement)) throw badRequest("Unknown ad spot");
    const channel = typeof req.query.channel === "string" && req.query.channel ? req.query.channel.slice(0, 120) : null;
    res.setHeader("Cache-Control", "no-store");
    ok(res, { ad: await pickAd(placement, channel) });
  })
);

// GET /api/image-ads/:id/click — counts the click and sends the viewer on.
router.get(
  "/:id/click",
  asyncHandler(async (req, res) => {
    const to = isUuid(req.params.id) ? await clickAd(req.params.id) : null;
    res.redirect(302, to ?? env.FRONTEND_URL);
  })
);

// ── network team ────────────────────────────────────────────────────────────
const staff = [authenticate, requireRole("channel_manager")];

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_BYTES, files: 2 },
  fileFilter: (_req, file, cb) => cb(null, file.mimetype in ART_TYPES),
});

const httpsUrl = z
  .string()
  .trim()
  .max(1000)
  .refine((u) => {
    try {
      return new URL(u).protocol === "https:";
    } catch {
      return false;
    }
  }, "Use a full https:// link");
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const createSchema = z.object({
  advertiserId: z.string().uuid(),
  placement: z.enum(["leaderboard", "rectangle", "billboard", "sponsor_logo"]),
  channelId: z.string().uuid().optional(),
  sponsorshipId: z.string().uuid().optional(),
  clickUrl: httpsUrl.optional(),
  altText: z.string().trim().min(2).max(200),
  startDate: date.optional(),
  endDate: date.optional(),
});

// GET /api/image-ads/admin — every image ad with its numbers.
router.get(
  "/admin",
  ...staff,
  asyncHandler(async (_req, res) => {
    const { rows } = await query(
      `SELECT a.id, a.placement, a.image_url, a.mobile_image_url, a.click_url, a.alt_text, a.start_date, a.end_date,
              a.is_active, a.impressions, a.clicks, a.created_at, a.advertiser_id, adv.name AS advertiser_name,
              a.channel_id, c.name AS channel_name, a.sponsorship_id, s.title AS sponsorship_title
         FROM ad_images a
         JOIN advertisers adv ON adv.id = a.advertiser_id
         LEFT JOIN channels c ON c.id = a.channel_id
         LEFT JOIN sponsorships s ON s.id = a.sponsorship_id
        ORDER BY a.is_active DESC, a.created_at DESC LIMIT 300`
    );
    ok(res, { ads: rows, sizes: SIZES, maxKb: MAX_BYTES / 1024 });
  })
);

// POST /api/image-ads/admin — multipart: image (+ mobileImage for a leaderboard) and the fields above.
router.post(
  "/admin",
  ...staff,
  upload.fields([{ name: "image", maxCount: 1 }, { name: "mobileImage", maxCount: 1 }]),
  asyncHandler(async (req: AuthedRequest, res) => {
    // Multipart sends every field as text; empty ones mean "not given".
    const raw = Object.fromEntries(
      Object.entries((req.body ?? {}) as Record<string, string>).filter(([, v]) => typeof v === "string" && v.trim() !== "")
    );
    const parsed = createSchema.safeParse(raw);
    if (!parsed.success) throw parsed.error;
    const b = parsed.data;
    const files = (req.files ?? {}) as Record<string, Express.Multer.File[]>;
    const image = files.image?.[0];
    const mobile = files.mobileImage?.[0];
    if (!image) throw badRequest(`Choose the ad image (JPG, PNG or WebP, up to ${MAX_BYTES / 1024} KB)`, "NO_IMAGE");
    if (mobile && b.placement !== "leaderboard") throw badRequest("Only a leaderboard has a phone version", "NO_MOBILE");
    if (b.placement !== "sponsor_logo" && !b.clickUrl) throw badRequest("Add the link the ad goes to", "NO_LINK");
    if (b.startDate && b.endDate && b.endDate < b.startDate) throw badRequest("The end date is before the start", "BAD_DATES");

    const adv = await query("SELECT 1 FROM advertisers WHERE id = $1", [b.advertiserId]);
    if (!adv.rowCount) throw notFound("Advertiser not found");
    if (b.channelId && !(await query("SELECT 1 FROM channels WHERE id = $1", [b.channelId])).rowCount) {
      throw notFound("Channel not found");
    }
    if (b.sponsorshipId) {
      const sp = await query("SELECT 1 FROM sponsorships WHERE id = $1 AND advertiser_id = $2", [b.sponsorshipId, b.advertiserId]);
      if (!sp.rowCount) throw badRequest("That sponsorship isn't this advertiser's", "BAD_SPONSORSHIP");
    }

    checkImage(image.buffer, b.placement);
    if (mobile) checkImage(mobile.buffer, "leaderboard_mobile");
    const imageUrl = await storeArt(`ad-images/${b.placement}`, image.buffer, image.mimetype);
    const mobileUrl = mobile ? await storeArt("ad-images/leaderboard-mobile", mobile.buffer, mobile.mimetype) : null;

    const { rows } = await query(
      `INSERT INTO ad_images (advertiser_id, sponsorship_id, placement, channel_id, image_url, mobile_image_url,
                              click_url, alt_text, start_date, end_date, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
      [b.advertiserId, b.sponsorshipId ?? null, b.placement, b.channelId ?? null, imageUrl, mobileUrl,
       b.clickUrl ?? null, b.altText, b.startDate ?? null, b.endDate ?? null, req.user!.id]
    );
    ok(res, { id: rows[0].id }, 201);
  })
);

// PATCH /api/image-ads/admin/:id { isActive?, clickUrl?, altText?, startDate?, endDate? }
router.patch(
  "/admin/:id",
  ...staff,
  validateBody(
    z.object({
      isActive: z.boolean().optional(),
      clickUrl: httpsUrl.nullable().optional(),
      altText: z.string().trim().min(2).max(200).optional(),
      startDate: date.nullable().optional(),
      endDate: date.nullable().optional(),
    }).strict()
  ),
  asyncHandler(async (req, res) => {
    if (!isUuid(req.params.id)) throw notFound("Ad not found");
    const b = req.body as { isActive?: boolean; clickUrl?: string | null; altText?: string; startDate?: string | null; endDate?: string | null };
    const sets: string[] = [];
    const vals: unknown[] = [req.params.id];
    const set = (col: string, v: unknown) => {
      vals.push(v);
      sets.push(`${col} = $${vals.length}`);
    };
    if (b.isActive !== undefined) set("is_active", b.isActive);
    if (b.clickUrl !== undefined) set("click_url", b.clickUrl);
    if (b.altText !== undefined) set("alt_text", b.altText);
    if (b.startDate !== undefined) set("start_date", b.startDate);
    if (b.endDate !== undefined) set("end_date", b.endDate);
    if (!sets.length) throw badRequest("Nothing to update");
    const r = await query(`UPDATE ad_images SET ${sets.join(", ")} WHERE id = $1`, vals);
    if (!r.rowCount) throw notFound("Ad not found");
    ok(res, { updated: true });
  })
);

// DELETE /api/image-ads/admin/:id
router.delete(
  "/admin/:id",
  ...staff,
  asyncHandler(async (req, res) => {
    if (!isUuid(req.params.id)) throw notFound("Ad not found");
    const r = await query("DELETE FROM ad_images WHERE id = $1", [req.params.id]);
    if (!r.rowCount) throw notFound("Ad not found");
    ok(res, { deleted: true });
  })
);

export default router;
