import { imageSize } from "image-size";
import { query } from "../config/database";
import { badRequest } from "../middleware/errorHandler";
import { publicChannel } from "./channelStatus";

// Image ads: banners in fixed spots on the website, and sponsor logos.

export type Placement = "leaderboard" | "rectangle" | "billboard" | "sponsor_logo";
export const PLACEMENTS: Placement[] = ["leaderboard", "rectangle", "billboard", "sponsor_logo"];

/** The size each spot is designed for. Uploads may be bigger (2× for sharp
 *  screens) but must keep the shape, within a small margin. */
export const SIZES: Record<Placement | "leaderboard_mobile", { w: number; h: number; label: string }> = {
  leaderboard: { w: 728, h: 90, label: "Leaderboard, 728 × 90" },
  leaderboard_mobile: { w: 320, h: 50, label: "Phone banner, 320 × 50" },
  rectangle: { w: 300, h: 250, label: "Rectangle, 300 × 250" },
  billboard: { w: 970, h: 250, label: "Billboard, 970 × 250" },
  sponsor_logo: { w: 600, h: 200, label: "Sponsor logo, 600 × 200" },
};
export const MAX_BYTES = 300 * 1024;

/** Refuse an image that is too heavy, too small, or the wrong shape for its spot. */
export function checkImage(bytes: Buffer, spot: keyof typeof SIZES): void {
  const want = SIZES[spot];
  if (bytes.length > MAX_BYTES) throw badRequest(`Ad images can be up to ${MAX_BYTES / 1024} KB. Export it smaller (JPG or WebP).`, "TOO_BIG");
  let w = 0;
  let h = 0;
  try {
    ({ width: w = 0, height: h = 0 } = imageSize(bytes));
  } catch {
    throw badRequest("That file isn't an image we can read", "BAD_IMAGE");
  }
  if (w < want.w || h < want.h) {
    throw badRequest(`${want.label} needs at least ${want.w} × ${want.h} px (this one is ${w} × ${h})`, "TOO_SMALL");
  }
  const off = Math.abs(w / h - want.w / want.h) / (want.w / want.h);
  if (off > 0.05) {
    throw badRequest(`${want.label} has to be that shape (this one is ${w} × ${h}). Try ${want.w} × ${want.h} or ${want.w * 2} × ${want.h * 2}.`, "WRONG_SHAPE");
  }
}

export interface ServedAd {
  id: string;
  imageUrl: string;
  mobileImageUrl: string | null;
  clickUrl: string | null;
  alt: string;
  advertiserName: string;
}

const LIVE = `a.is_active
  AND (a.start_date IS NULL OR a.start_date <= CURRENT_DATE)
  AND (a.end_date IS NULL OR a.end_date >= CURRENT_DATE)
  AND (a.sponsorship_id IS NULL OR EXISTS (
        SELECT 1 FROM sponsorships s WHERE s.id = a.sponsorship_id AND s.is_active
          AND (s.end_date IS NULL OR s.end_date >= CURRENT_DATE)))
  AND (a.channel_id IS NULL OR EXISTS (SELECT 1 FROM channels c WHERE c.id = a.channel_id AND ${publicChannel("c")}))`;

/**
 * One ad for a spot. On a channel's pages, that channel's own ads come first,
 * then network-wide ones; elsewhere only network-wide ads run. Counts the view.
 */
export async function pickAd(placement: Placement, channelSlug: string | null): Promise<ServedAd | null> {
  const { rows } = await query<{
    id: string; image_url: string; mobile_image_url: string | null; click_url: string | null; alt_text: string; name: string;
  }>(
    `SELECT a.id, a.image_url, a.mobile_image_url, a.click_url, a.alt_text, adv.name
       FROM ad_images a JOIN advertisers adv ON adv.id = a.advertiser_id
       LEFT JOIN channels ch ON ch.id = a.channel_id
      WHERE a.placement = $1 AND ${LIVE}
        AND (a.channel_id IS NULL OR ch.slug = $2)
      ORDER BY (a.channel_id IS NOT NULL) DESC, random()
      LIMIT 1`,
    [placement, channelSlug]
  );
  const a = rows[0];
  if (!a) return null;
  void query("UPDATE ad_images SET impressions = impressions + 1 WHERE id = $1", [a.id]).catch(() => undefined);
  return {
    id: a.id,
    imageUrl: a.image_url,
    mobileImageUrl: a.mobile_image_url,
    clickUrl: a.click_url,
    alt: a.alt_text,
    advertiserName: a.name,
  };
}

/** Count a click and return where it goes (null: no link, or not running). */
export async function clickAd(id: string): Promise<string | null> {
  const { rows } = await query<{ click_url: string | null }>(
    `UPDATE ad_images a SET clicks = clicks + 1 WHERE a.id = $1 AND ${LIVE} RETURNING a.click_url`,
    [id]
  );
  return rows[0]?.click_url ?? null;
}
