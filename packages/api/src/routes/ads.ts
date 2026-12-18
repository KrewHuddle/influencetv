import { Router, type Router as ExpressRouter } from "express";
import { midrollPoints } from "../services/adPods";
import jwt from "jsonwebtoken";
import { query } from "../config/database";
import { authenticate } from "../middleware/auth";
import { requireRole } from "../middleware/requireRole";
import { asyncHandler } from "../utils/asyncHandler";
import { ok } from "../utils/response";
import { badRequest, notFound } from "../middleware/errorHandler";
import { env } from "../config/env";
import { adDecisionEngine } from "../services/AdDecisionEngine";
import { adImpressionsTotal } from "../config/metrics";
import { playlistNow } from "../services/playlists";
import { isUuid } from "../middleware/channelAccess";
import { beaconPath, beaconToken, recordBeacon } from "../services/adBeacons";
import type { JwtAccessPayload } from "../types";

const router: ExpressRouter = Router();

// ─────────────────── PUBLIC: VOD ad serving (before the operator gate) ───────
// GET /api/ads/vod?videoId= — returns pre-roll (+ one mid-roll) for the player.
// Premium/Ultra viewers are ad-free; anonymous/free viewers get ads. Serving
// records the impression (VOD = 1 per play).
router.get(
  "/vod",
  asyncHandler(async (req, res) => {
    const videoId = (req.query.videoId as string) ?? null;

    // Optional auth: if a valid token says premium/ultra, serve no ads.
    const header = req.headers.authorization;
    if (header?.startsWith("Bearer ")) {
      try {
        const payload = jwt.verify(header.slice(7), env.JWT_ACCESS_SECRET) as JwtAccessPayload;
        if (payload.plan === "premium" || payload.plan === "ultra") {
          ok(res, { ads: [], preroll: null, midroll: null });
          return;
        }
      } catch {
        /* invalid token → treat as free viewer */
      }
    }

    // Channel-only campaigns follow the video's channel.
    const vch = await query<{ channel_id: string | null }>("SELECT channel_id FROM videos WHERE id = $1", [videoId]).catch(() => null);
    const selections = await adDecisionEngine.selectAdsForBreak(60, vch?.rows[0]?.channel_id ?? null, videoId && isUuid(videoId) ? videoId : null);
    const preroll = selections[0] ?? null;
    const midroll = selections[1] ?? null;
    const served = [preroll, midroll].filter(Boolean) as NonNullable<typeof preroll>[];
    // Players that send ?count=play report each ad when it starts (beaconUrl);
    // older players are still counted when the ads are handed out.
    const onPlay = req.query.count === "play";
    if (served.length > 0 && !onPlay) {
      await adDecisionEngine.recordImpressions(served, 1, "vod", videoId);
      adImpressionsTotal.inc({ placement: "vod" }, served.length);
    }
    const out = (a: NonNullable<typeof preroll>) => ({
      creativeVideoId: a.creativeVideoId,
      hlsUrl: a.hlsUrl,
      durationSeconds: a.durationSeconds,
      advertiserName: a.advertiserName,
      beaconUrl: onPlay ? beaconPath(beaconToken(a, "vod", videoId, "vod")) : null,
    });
    // Tubi-style pods for players that count plays: up to 60s before the
    // video, and up to 90s at each natural pause about every 12 minutes.
    let prerollPod: ReturnType<typeof out>[] = [];
    let midrolls: Array<{ atSeconds: number; ads: ReturnType<typeof out>[] }> = [];
    if (onPlay && videoId && isUuid(videoId)) {
      prerollPod = selections.map(out);
      const v = await query<{ duration_seconds: number | null; ad_cue_points: number[] | null }>(
        "SELECT duration_seconds, ad_cue_points FROM videos WHERE id = $1",
        [videoId]
      ).catch(() => null);
      const points = midrollPoints(v?.rows[0]?.duration_seconds ?? 0, v?.rows[0]?.ad_cue_points);
      if (points.length) {
        const pod = await adDecisionEngine.selectAdsForBreak(90, vch?.rows[0]?.channel_id ?? null, videoId);
        if (pod.length) midrolls = points.map((atSeconds) => ({ atSeconds, ads: pod.map(out) }));
      }
    }
    ok(res, { preroll: preroll && out(preroll), midroll: midroll && out(midroll), prerollPod, midrolls });
  })
);

// GET /api/ads/vast?videoId=&slot=pre|mid — the same VOD ads as /vod, as an
// IAB VAST 3.0 ad pod for players that need it (Roku's RAF). Each ad is counted
// when the player fires its <Impression> beacon, i.e. when it actually plays. An empty <VAST/> means "no ads this break".
const xmlEscape = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const vastDuration = (sec: number) => {
  const t = Math.max(1, Math.round(sec));
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(Math.floor(t / 3600))}:${p(Math.floor((t % 3600) / 60))}:${p(t % 60)}`;
};

router.get(
  "/vast",
  asyncHandler(async (req, res) => {
    const videoId = typeof req.query.videoId === "string" && isUuid(req.query.videoId) ? req.query.videoId : null;
    const slot = req.query.slot === "mid" ? "mid" : "pre";
    res.type("application/xml").set("Cache-Control", "no-store");

    const vch = videoId
      ? await query<{ channel_id: string | null }>("SELECT channel_id FROM videos WHERE id = $1", [videoId]).catch(() => null)
      : null;
    // Pre-roll: up to 60s of ads; mid-roll: up to 90s. TV ads are :15/:30/:60.
    const selections = (await adDecisionEngine.selectAdsForBreak(slot === "mid" ? 90 : 60, vch?.rows[0]?.channel_id ?? null, videoId))
      .filter((s) => s.hlsUrl && s.durationSeconds > 0 && s.durationSeconds <= 120);

    if (selections.length === 0) {
      res.send('<?xml version="1.0" encoding="UTF-8"?><VAST version="3.0"/>');
      return;
    }
    // Counted when the player fires each ad's <Impression> (i.e. it played).
    const base = `${req.protocol}://${req.get("host")}`;
    const ads = selections
      .map(
        (s, i) => `<Ad id="${xmlEscape(s.campaignId)}" sequence="${i + 1}"><InLine>
<AdSystem>Influence TV</AdSystem>
<AdTitle>${xmlEscape(s.advertiserName ?? "Sponsor")}</AdTitle>
<Impression><![CDATA[${base}${beaconPath(beaconToken(s, "vod", videoId, "vast"))}]]></Impression>
<Creatives><Creative id="${xmlEscape(s.creativeVideoId)}" sequence="1"><Linear>
<Duration>${vastDuration(s.durationSeconds)}</Duration>
<MediaFiles><MediaFile delivery="streaming" type="application/x-mpegURL" width="1920" height="1080"><![CDATA[${s.hlsUrl}]]></MediaFile></MediaFiles>
</Linear></Creative></Creatives>
</InLine></Ad>`
      )
      .join("\n");
    res.send(`<?xml version="1.0" encoding="UTF-8"?>\n<VAST version="3.0">\n${ads}\n</VAST>`);
  })
);

// GET /api/ads/beacon?t= — an ad started playing. Counts it once (signed,
// single-use token from the ad response). Always answers 204 so players and
// pixels never retry.
router.get(
  "/beacon",
  asyncHandler(async (req, res) => {
    const t = typeof req.query.t === "string" ? req.query.t : "";
    if (t) await recordBeacon(t).catch(() => false);
    res.status(204).set("Cache-Control", "no-store").end();
  })
);

// GET /api/ads/playlist-break?channelId= — the ads for the break a playlist
// channel is in right now, fitted to the time left in it. Each viewer's player
// asks once per break; each ad that plays is one view, credited to the home
// channel of the show the break sits in.
router.get(
  "/playlist-break",
  asyncHandler(async (req, res) => {
    const channelId = req.query.channelId as string;
    if (!isUuid(channelId)) throw badRequest("channelId required");

    const header = req.headers.authorization;
    if (header?.startsWith("Bearer ")) {
      try {
        const payload = jwt.verify(header.slice(7), env.JWT_ACCESS_SECRET) as JwtAccessPayload;
        if (payload.plan === "premium" || payload.plan === "ultra") {
          ok(res, { ads: [] });
          return;
        }
      } catch {
        /* invalid token → treat as free viewer */
      }
    }

    // Only while the channel's clock is actually in a break.
    const pos = await playlistNow(channelId);
    if (!pos || pos.kind !== "break" || pos.remainingSeconds < 5) {
      ok(res, { ads: [] });
      return;
    }
    const picked = await adDecisionEngine.selectAdsForBreak(pos.remainingSeconds, channelId, pos.next.videoId ?? null);
    // Keep only ads that can play in a browser and finish before the break does.
    const ads: typeof picked = [];
    let used = 0;
    for (const a of picked) {
      if (!a.hlsUrl || used + a.durationSeconds > pos.remainingSeconds) continue;
      ads.push(a);
      used += a.durationSeconds;
    }
    // Ad money follows the show: credit the home channel of the video this
    // break follows (a creator's upload airing on the main channel earns for
    // that creator's channel), else this channel.
    const home = await query<{ channel_id: string | null }>("SELECT channel_id FROM videos WHERE id = $1", [pos.entry.videoId]).catch(() => null);
    const creditTo = home?.rows[0]?.channel_id ?? channelId;
    const onPlay = req.query.count === "play";
    if (ads.length > 0 && !onPlay) {
      await adDecisionEngine.recordImpressions(ads, 1, "linear", creditTo);
      adImpressionsTotal.inc({ placement: "playlist" }, ads.length);
    }
    ok(res, {
      ads: ads.map((a) => ({
        creativeVideoId: a.creativeVideoId,
        hlsUrl: a.hlsUrl,
        durationSeconds: a.durationSeconds,
        advertiserName: a.advertiserName,
        beaconUrl: onPlay ? beaconPath(beaconToken(a, "linear", creditTo, "playlist")) : null,
      })),
    });
  })
);

// ─────────────────── operator-gated routes below ───────
router.use(authenticate, requireRole("channel_manager", "super_admin"));

// ─────────────────────── campaigns ───────────────────────

// POST /api/ads/campaigns
router.post(
  "/campaigns",
  asyncHandler(async (req, res) => {
    const b = req.body as {
      advertiserName?: string;
      videoId?: string;
      budgetCents?: number;
      cpmCents?: number;
      impressionsTarget?: number;
      startDate?: string;
      endDate?: string;
    };
    if (!b.advertiserName || !b.videoId) {
      throw badRequest("advertiserName and videoId (creative) required");
    }
    const creative = await query("SELECT status FROM videos WHERE id = $1", [b.videoId]);
    if (!creative.rows[0]) throw notFound("Creative video not found");

    const { rows } = await query(
      `INSERT INTO ad_campaigns
         (advertiser_name, video_id, budget_cents, cpm_cents, impressions_target,
          start_date, end_date, is_active)
       VALUES ($1,$2,$3,$4,$5,$6,$7,true)
       RETURNING id, advertiser_name, video_id, budget_cents, cpm_cents,
                 impressions_target, impressions_served, start_date, end_date, is_active`,
      [
        b.advertiserName, b.videoId, b.budgetCents ?? null, b.cpmCents ?? 2000,
        b.impressionsTarget ?? null, b.startDate ?? null, b.endDate ?? null,
      ]
    );
    ok(res, { campaign: rows[0] }, 201);
  })
);

// GET /api/ads/campaigns
router.get(
  "/campaigns",
  asyncHandler(async (_req, res) => {
    const { rows } = await query(
      `SELECT c.id, c.advertiser_name, c.video_id, c.budget_cents, c.cpm_cents,
              c.impressions_target, c.impressions_served, c.start_date, c.end_date,
              c.is_active,
              (c.cpm_cents * c.impressions_served / 1000) AS spend_cents,
              v.title AS creative_title, v.duration_seconds AS creative_duration
       FROM ad_campaigns c
       LEFT JOIN videos v ON v.id = c.video_id
       ORDER BY c.created_at DESC`
    );
    ok(res, { campaigns: rows });
  })
);

// PATCH /api/ads/campaigns/:id  (update / activate / pause)
router.patch(
  "/campaigns/:id",
  asyncHandler(async (req, res) => {
    const b = req.body as {
      advertiserName?: string;
      budgetCents?: number;
      cpmCents?: number;
      impressionsTarget?: number;
      startDate?: string;
      endDate?: string;
      isActive?: boolean;
    };
    const { rows } = await query(
      `UPDATE ad_campaigns SET
         advertiser_name    = COALESCE($1, advertiser_name),
         budget_cents       = COALESCE($2, budget_cents),
         cpm_cents          = COALESCE($3, cpm_cents),
         impressions_target = COALESCE($4, impressions_target),
         start_date         = COALESCE($5, start_date),
         end_date           = COALESCE($6, end_date),
         is_active          = COALESCE($7, is_active)
       WHERE id = $8
       RETURNING id, advertiser_name, is_active, impressions_served`,
      [
        b.advertiserName ?? null, b.budgetCents ?? null, b.cpmCents ?? null,
        b.impressionsTarget ?? null, b.startDate ?? null, b.endDate ?? null,
        b.isActive ?? null, req.params.id,
      ]
    );
    if (!rows[0]) throw notFound("Campaign not found");
    ok(res, { campaign: rows[0] });
  })
);

// DELETE /api/ads/campaigns/:id
router.delete(
  "/campaigns/:id",
  asyncHandler(async (req, res) => {
    const r = await query("DELETE FROM ad_campaigns WHERE id = $1", [req.params.id]);
    if (!r.rowCount) throw notFound("Campaign not found");
    ok(res, { success: true });
  })
);

// ─────────────────────── ad pods (manual, optional) ───────────────────────

// POST /api/ads/pods  { name, ads: [{ videoId, durationSeconds }] }
router.post(
  "/pods",
  asyncHandler(async (req, res) => {
    const b = req.body as { name?: string; ads?: Array<{ videoId: string; durationSeconds: number }> };
    if (!Array.isArray(b.ads) || b.ads.length === 0) throw badRequest("ads array required");
    const total = b.ads.reduce((n, a) => n + (a.durationSeconds || 0), 0);
    const { rows } = await query(
      `INSERT INTO ad_pods (name, total_duration_seconds, ads)
       VALUES ($1,$2,$3) RETURNING id, name, total_duration_seconds, ads`,
      [b.name ?? "Ad Pod", total, JSON.stringify(b.ads)]
    );
    ok(res, { pod: rows[0] }, 201);
  })
);

// GET /api/ads/pods
router.get(
  "/pods",
  asyncHandler(async (_req, res) => {
    const { rows } = await query(
      "SELECT id, name, total_duration_seconds, ads, created_at FROM ad_pods ORDER BY created_at DESC"
    );
    ok(res, { pods: rows });
  })
);

// ─────────────────────── reporting + decision ───────────────────────

// GET /api/ads/report — per-campaign impressions + derived revenue.
router.get(
  "/report",
  asyncHandler(async (_req, res) => {
    const campaigns = await query(
      `SELECT c.id, c.advertiser_name, c.cpm_cents, c.budget_cents,
              c.impressions_served, c.impressions_target,
              (c.cpm_cents * c.impressions_served / 1000) AS revenue_cents,
              c.is_active
       FROM ad_campaigns c
       ORDER BY revenue_cents DESC`
    );
    const totals = await query<{ impressions: string; revenue_cents: string }>(
      "SELECT COALESCE(SUM(impressions),0) AS impressions, COALESCE(SUM(revenue_cents),0) AS revenue_cents FROM ad_impressions"
    );
    ok(res, {
      campaigns: campaigns.rows,
      totals: {
        impressions: Number(totals.rows[0]?.impressions ?? 0),
        revenueCents: Number(totals.rows[0]?.revenue_cents ?? 0),
      },
    });
  })
);

// GET /api/ads/decision?targetSeconds=90 — dry-run: preview the fill, no record.
router.get(
  "/decision",
  asyncHandler(async (req, res) => {
    const target = Math.min(600, Math.max(1, Number(req.query.targetSeconds) || 60));
    const selections = await adDecisionEngine.selectAdsForBreak(target);
    ok(res, {
      targetSeconds: target,
      filledSeconds: selections.reduce((n, s) => n + s.durationSeconds, 0),
      ads: selections,
    });
  })
);

export default router;
