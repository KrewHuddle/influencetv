import { Router, type Router as ExpressRouter } from "express";
import { randomBytes, timingSafeEqual } from "crypto";
import { z } from "zod";
import { query } from "../config/database";
import { env } from "../config/env";
import { logger } from "../config/logger";
import { TRANSIT, coinPackById, type TransitPassPlan } from "../config/pricing";
import { createCheckout, stripeEnabled } from "../config/stripe";
import { authenticate, optionalAuth } from "../middleware/auth";
import { requireRole } from "../middleware/requireRole";
import { isUuid } from "../middleware/channelAccess";
import { badRequest, notFound, unauthorized } from "../middleware/errorHandler";
import { publicChannel } from "../services/channelStatus";
import { priceIdFor } from "../services/stripeCatalog";
import {
  EPISODE_ORDER,
  claimAdReward,
  claimDailyBonus,
  creditCoins,
  hideLocked,
  requireVideo,
  unlockWithAd,
  unlockWithCoins,
  walletSummary,
} from "../services/transit";
import { verifyAdmobCallback } from "../services/admobSsv";
import { handleRevenueCatEvent, type RevenueCatEvent } from "../services/transitBilling";
import { asyncHandler } from "../utils/asyncHandler";
import { ok } from "../utils/response";
import { validateBody } from "../utils/validate";
import type { AuthedRequest } from "../types";

// Transit TV app API. Viewers: /api/transit/... ; network staff: /api/transit/admin/...

const router: ExpressRouter = Router();

// A viewer without an account still gets the free episodes.
const maybeAuth = optionalAuth;

const IN_APP = `s.transit_category IS NOT NULL AND s.status = 'published'
  AND EXISTS (SELECT 1 FROM channels c WHERE c.id = s.channel_id AND ${publicChannel("c")})
  AND EXISTS (SELECT 1 FROM videos v WHERE v.show_id = s.id AND v.status = 'ready')`;

const SHOW_CARD = `s.id, s.slug, s.title, s.description, s.transit_category AS category, s.poster_url, s.banner_url,
  s.free_episodes, s.coin_price, s.featured_rank, s.tags, s.genres, s.hidden_gem, s.updated_at,
  (SELECT COUNT(*)::int FROM videos v WHERE v.show_id = s.id AND v.status = 'ready') AS episode_count,
  COALESCE(s.poster_url, (SELECT v.thumbnail_url FROM videos v LEFT JOIN show_seasons se ON se.id = v.season_id
     WHERE v.show_id = s.id AND v.status = 'ready' ORDER BY ${EPISODE_ORDER} LIMIT 1)) AS image_url`;

// GET /api/transit/config — categories and prices, for the paywall.
router.get(
  "/config",
  asyncHandler(async (_req, res) => {
    ok(res, {
      categories: TRANSIT.categories,
      genres: TRANSIT.genres,
      coinPacks: TRANSIT.coinPacks,
      pass: TRANSIT.pass,
      adUnlocksPerDay: TRANSIT.adUnlocksPerDay,
      dailyBonusCoins: TRANSIT.dailyBonusCoins,
      adRewardCoins: TRANSIT.adRewardCoins,
      adRewardsPerDay: TRANSIT.adRewardsPerDay,
      checkInCoins: TRANSIT.checkInCoins,
      webCheckout: stripeEnabled,
    });
  })
);

// Views in the last 7 days, for Trending.
const TRENDING = `COALESCE((SELECT SUM(tv.views) FROM transit_show_views tv
  WHERE tv.show_id = s.id AND tv.day > CURRENT_DATE - 7), 0)::int`;
// When the newest episode came out, for New.
const LATEST = `(SELECT MAX(COALESCE(v.published_at, v.created_at)) FROM videos v WHERE v.show_id = s.id AND v.status = 'ready')`;

const GENRE_IDS = new Set(TRANSIT.genres.map((g) => g.id));
const genreByKey = (v: string) =>
  TRANSIT.genres.find((g) => g.id === v.toLowerCase() || g.name.toLowerCase() === v.toLowerCase()) ?? null;
// Tags that are not worth a Browse chip: the categories again, words too
// vague to browse by, and the network's own internal markers.
const HIDDEN_TAGS = new Set(["series", "quick", "daily", "morning", "podcast", "inspiring", ...TRANSIT.categories.map((c) => c.id)]);
// Tags that mean a genre are shown as that genre's chip instead.
const TAG_GENRE: Record<string, string> = {
  marriage: "marriage-family", relationships: "marriage-family", family: "marriage-family",
  entrepreneur: "hustle", "mental health": "real-talk", "second chance": "second-chances",
};
const showTag = (t: string) =>
  !HIDDEN_TAGS.has(t.toLowerCase()) && !/^influence-/i.test(t) && !genreByKey(t) && !TAG_GENRE[t.toLowerCase()];

// GET /api/transit/home — the carousel, then Must-sees, Trending, New,
// Hidden Gems, and one shelf per category.
router.get(
  "/home",
  asyncHandler(async (_req, res) => {
    const { rows } = await query<{ category: string; featured_rank: number | null; hidden_gem: boolean; trending: number; latest: string }>(
      `SELECT ${SHOW_CARD}, ${TRENDING} AS trending, ${LATEST} AS latest FROM shows s WHERE ${IN_APP}
        ORDER BY s.featured_rank NULLS LAST, s.updated_at DESC LIMIT 400`
    );
    const featured = rows.filter((r) => r.featured_rank !== null);
    const byTrend = [...rows].filter((r) => r.trending > 0).sort((a, b) => b.trending - a.trending);
    const byNew = [...rows].sort((a, b) => +new Date(b.latest) - +new Date(a.latest));
    ok(res, {
      carousel: featured.slice(0, 5),
      // Kept for older app builds: the carousel and Must-sees together.
      featured: featured.slice(0, 10),
      mustSees: featured.slice(0, 20),
      trending: (byTrend.length ? byTrend : byNew).slice(0, 20),
      newReleases: byNew.slice(0, 20),
      hiddenGems: rows.filter((r) => r.hidden_gem).slice(0, 20),
      shelves: TRANSIT.categories
        .map((c) => ({ ...c, shows: rows.filter((r) => r.category === c.id).slice(0, 20) }))
        .filter((sh) => sh.shows.length),
      // One row per genre with at least two shows.
      genreShelves: TRANSIT.genres
        .map((g) => ({ ...g, shows: rows.filter((r) => (r as unknown as { genres: string[] }).genres?.includes(g.id)).slice(0, 20) }))
        .filter((sh) => sh.shows.length >= 2),
    });
  })
);

// GET /api/transit/tags — every tag in use, most-used first (Browse chips).
router.get(
  "/tags",
  asyncHandler(async (_req, res) => {
    const [tagRows, genreRows] = await Promise.all([
      query<{ tag: string; shows: number }>(
        `SELECT t AS tag, COUNT(*)::int AS shows FROM shows s, unnest(s.tags) t
          WHERE ${IN_APP} GROUP BY t ORDER BY shows DESC, t LIMIT 200`
      ),
      query<{ genre: string; shows: number }>(
        `SELECT g AS genre, COUNT(*)::int AS shows FROM shows s, unnest(s.genres) g
          WHERE ${IN_APP} GROUP BY g`
      ),
    ]);
    const counts = new Map(genreRows.rows.map((r) => [r.genre, r.shows]));
    const genres = TRANSIT.genres.filter((g) => counts.get(g.id)).map((g) => ({ ...g, shows: counts.get(g.id)! }));
    // Same tag typed two ways ("second chance", "Second Chance") shows once.
    const merged = new Map<string, { tag: string; shows: number }>();
    for (const r of tagRows.rows.filter((r) => showTag(r.tag))) {
      const k = r.tag.toLowerCase().replace(/s$/, "");
      const cur = merged.get(k);
      if (cur) cur.shows += r.shows;
      else merged.set(k, { ...r });
    }
    // Genres lead the chip list, so app builds that only know "tags" show them too.
    const tags = [...genres.map((g) => ({ tag: g.name, shows: g.shows })), ...[...merged.values()].slice(0, 40)];
    ok(res, { categories: TRANSIT.categories, genres, tags });
  })
);

// GET /api/transit/browse?category=&tag=&sort=popular|new&page= — the poster grid.
router.get(
  "/browse",
  asyncHandler(async (req, res) => {
    const per = 24;
    const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
    const category = typeof req.query.category === "string" && TRANSIT.categories.some((c) => c.id === req.query.category) ? req.query.category : null;
    let tag = typeof req.query.tag === "string" && req.query.tag.trim() ? req.query.tag.trim().slice(0, 40) : null;
    // ?genre=romance, or a genre chip sent as a tag by older app builds.
    const genreParam = typeof req.query.genre === "string" ? genreByKey(req.query.genre) : null;
    const genre = genreParam?.id ?? (tag && genreByKey(tag)?.id) ?? null;
    if (genre && tag && genreByKey(tag)) tag = null;
    const sort = req.query.sort === "new" ? `${LATEST} DESC NULLS LAST` : `${TRENDING} DESC, s.featured_rank NULLS LAST, s.updated_at DESC`;
    const where = `${IN_APP} AND ($1::text IS NULL OR s.transit_category = $1)
      AND ($2::text IS NULL OR EXISTS (SELECT 1 FROM unnest(s.tags) t WHERE lower(t) = lower($2) OR lower(t) = lower($2) || 's' OR lower(t) || 's' = lower($2)))
      AND ($3::text IS NULL OR $3 = ANY(s.genres))`;
    const [list, count] = await Promise.all([
      query(`SELECT ${SHOW_CARD} FROM shows s WHERE ${where} ORDER BY ${sort} LIMIT ${per} OFFSET $4`, [category, tag, genre, (page - 1) * per]),
      query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM shows s WHERE ${where}`, [category, tag, genre]),
    ]);
    ok(res, {
      shows: list.rows, page, pages: Math.max(1, Math.ceil(count.rows[0].n / per)), total: count.rows[0].n,
      category, tag: tag ?? (genre ? genreByKey(genre)!.name : null), genre,
    });
  })
);

// GET /api/transit/search?q= — shows by title, description or tag.
router.get(
  "/search",
  asyncHandler(async (req, res) => {
    const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 80) : "";
    if (!q) {
      const { rows } = await query(`SELECT ${SHOW_CARD} FROM shows s WHERE ${IN_APP} ORDER BY ${TRENDING} DESC, s.updated_at DESC LIMIT 10`);
      return ok(res, { q, shows: [], trending: rows });
    }
    const { rows } = await query(
      `SELECT ${SHOW_CARD} FROM shows s WHERE ${IN_APP}
          AND (s.title ILIKE '%' || $1 || '%' OR s.description ILIKE '%' || $1 || '%'
               OR EXISTS (SELECT 1 FROM unnest(s.tags) t WHERE t ILIKE '%' || $1 || '%')
               OR s.genres && $2::text[])
        ORDER BY (s.title ILIKE $1 || '%') DESC, ${TRENDING} DESC LIMIT 40`,
      [q.replace(/[%_\\]/g, ""), TRANSIT.genres.filter((g) => g.name.toLowerCase().includes(q.toLowerCase())).map((g) => g.id)]
    );
    ok(res, { q, shows: rows, trending: [] });
  })
);

// POST /api/transit/views { videoId } — an episode started (counts toward Trending).
router.post(
  "/views",
  validateBody(z.object({ videoId: z.string().uuid() }).strict()),
  asyncHandler(async (req, res) => {
    await query(
      `INSERT INTO transit_show_views (show_id, day, views)
       SELECT v.show_id, CURRENT_DATE, 1 FROM videos v WHERE v.id = $1 AND v.show_id IS NOT NULL
       ON CONFLICT (show_id, day) DO UPDATE SET views = transit_show_views.views + 1`,
      [(req.body as { videoId: string }).videoId]
    );
    ok(res, { counted: true });
  })
);

// GET /api/transit/category/:id — every show in a category.
router.get(
  "/category/:id",
  asyncHandler(async (req, res) => {
    const cat = TRANSIT.categories.find((c) => c.id === req.params.id);
    if (!cat) throw notFound("Category not found");
    const { rows } = await query(
      `SELECT ${SHOW_CARD} FROM shows s WHERE ${IN_APP} AND s.transit_category = $1
        ORDER BY s.featured_rank NULLS LAST, s.updated_at DESC`,
      [cat.id]
    );
    ok(res, { category: cat, shows: rows });
  })
);

// GET /api/transit/feed?offset=&limit=&seed= — the swipe feed: every show's
// first episode (the hook), then the rest of the free episodes. The order is
// shuffled per viewer: the app sends a new seed each time it opens, so the feed
// is fresh every visit but stays put while scrolling. Without a seed (older
// builds) the shuffle changes once a day per viewer.
router.get(
  "/feed",
  maybeAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const limit = Math.min(20, Math.max(1, Number(req.query.limit) || 10));
    const offset = Math.max(0, Number(req.query.offset) || 0);
    const given = typeof req.query.seed === "string" ? req.query.seed.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40) : "";
    const seed = given || `${req.user?.id ?? req.ip ?? "anon"}:${new Date().toISOString().slice(0, 10)}`;
    const { rows } = await query<{ id: string; hls_url: string | null; youtube_video_id: string | null }>(
      `WITH eps AS (
         SELECT v.id, v.title, LEFT(v.description, 300) AS description, v.hls_url, v.youtube_video_id,
                v.thumbnail_url, v.duration_seconds, v.is_vertical, v.published_at, v.created_at,
                s.id AS show_id, s.slug AS show_slug, s.title AS show_title, s.transit_category AS category,
                s.featured_rank, s.free_episodes, s.updated_at AS show_updated,
                row_number() OVER (PARTITION BY s.id ORDER BY ${EPISODE_ORDER})::int AS episode_index,
                v.show_added_at
           FROM videos v JOIN shows s ON s.id = v.show_id
           LEFT JOIN show_seasons se ON se.id = v.season_id
          WHERE v.status = 'ready' AND ${IN_APP}
       )
       SELECT * FROM eps
        WHERE episode_index = 1 OR (free_episodes IS NULL OR episode_index <= free_episodes)
        ORDER BY (episode_index = 1) DESC,
                 -- Shuffle by viewer and visit. Featured shows get a head start so
                 -- they usually land in the first screens, but not in a fixed order.
                 ('x' || substr(md5(id::text || $3), 1, 8))::bit(32)::int::float8 / 4294967296.0
                   - CASE WHEN featured_rank IS NOT NULL THEN 0.35 ELSE 0 END
                   -- Episodes added to their show in the last 7 days lead the shuffle.
                   - CASE WHEN show_added_at > NOW() - interval '7 days' THEN 1.0 ELSE 0 END
        LIMIT $1 OFFSET $2`,
      [limit + 1, offset, seed]
    );
    const items = await hideLocked(req.user?.id ?? null, rows.slice(0, limit));
    ok(res, { items, nextOffset: rows.length > limit ? offset + limit : null });
  })
);

// GET /api/transit/shows/:slug — a show and its episodes in order, each
// marked free, unlocked or locked (with its price) for this viewer.
router.get(
  "/shows/:slug",
  maybeAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const show = await query<{ id: string }>(`SELECT ${SHOW_CARD} FROM shows s WHERE s.slug = $1 AND ${IN_APP}`, [req.params.slug]);
    if (!show.rows[0]) throw notFound("Show not found");
    const eps = await query<{ id: string; hls_url: string | null; youtube_video_id: string | null }>(
      `SELECT v.id, v.title, LEFT(v.description, 500) AS description, v.hls_url, v.youtube_video_id, v.thumbnail_url,
              v.duration_seconds, v.is_vertical, se.number AS season_number, v.episode_number,
              row_number() OVER (ORDER BY ${EPISODE_ORDER})::int AS episode_index
         FROM videos v LEFT JOIN show_seasons se ON se.id = v.season_id
        WHERE v.show_id = $1 AND v.status = 'ready'
        ORDER BY ${EPISODE_ORDER}`,
      [show.rows[0].id]
    );
    // More like this: same category or a shared tag, most watched first.
    const rec = await query<{ id: string }>(
      `SELECT ${SHOW_CARD} FROM shows s, shows me
        WHERE me.id = $1 AND s.id <> me.id AND ${IN_APP}
          AND (s.transit_category = me.transit_category OR s.tags && me.tags)
        ORDER BY (s.tags && me.tags) DESC, ${TRENDING} DESC LIMIT 10`,
      [show.rows[0].id]
    );
    // The channel it comes from, and that channel's other shows in the app.
    const channel = await query<{ id: string; name: string; slug: string; logo_url: string | null }>(
      `SELECT c.id, c.name, c.slug, c.artwork_url AS logo_url FROM shows me JOIN channels c ON c.id = me.channel_id WHERE me.id = $1`,
      [show.rows[0].id]
    );
    const fromChannel = await query<{ id: string }>(
      `SELECT ${SHOW_CARD} FROM shows s, shows me
        WHERE me.id = $1 AND s.channel_id = me.channel_id AND s.id <> me.id AND ${IN_APP}
        ORDER BY s.featured_rank NULLS LAST, ${TRENDING} DESC LIMIT 10`,
      [show.rows[0].id]
    );
    const fromIds = new Set(fromChannel.rows.map((r) => r.id));
    ok(res, {
      show: show.rows[0],
      episodes: await hideLocked(req.user?.id ?? null, eps.rows),
      channel: channel.rows[0] ? { name: channel.rows[0].name, slug: channel.rows[0].slug, logo_url: channel.rows[0].logo_url } : null,
      moreFromChannel: fromChannel.rows,
      recommended: rec.rows.filter((r) => !fromIds.has(r.id)),
    });
  })
);

// GET /api/transit/episodes/:videoId — one episode to play (or its price),
// with the next one so the player can roll on.
router.get(
  "/episodes/:videoId",
  maybeAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!isUuid(req.params.videoId)) throw notFound("Episode not found");
    const { rows } = await query<{ id: string; show_id: string | null; hls_url: string | null; youtube_video_id: string | null }>(
      `SELECT v.id, v.title, v.description, v.hls_url, v.youtube_video_id, v.thumbnail_url, v.duration_seconds,
              v.is_vertical, v.show_id, s.slug AS show_slug, s.title AS show_title
         FROM videos v LEFT JOIN shows s ON s.id = v.show_id
        WHERE v.id = $1 AND v.status = 'ready'`,
      [req.params.videoId]
    );
    if (!rows[0]) throw notFound("Episode not found");
    let next: string | null = null;
    let index: number | null = null;
    if (rows[0].show_id) {
      const order = await query<{ id: string }>(
        `SELECT v.id FROM videos v LEFT JOIN show_seasons se ON se.id = v.season_id
          WHERE v.show_id = $1 AND v.status = 'ready' ORDER BY ${EPISODE_ORDER}`,
        [rows[0].show_id]
      );
      const at = order.rows.findIndex((r) => r.id === rows[0].id);
      index = at + 1;
      next = order.rows[at + 1]?.id ?? null;
    }
    const [episode] = await hideLocked(req.user?.id ?? null, rows);
    ok(res, { episode: { ...episode, episode_index: index }, nextEpisodeId: next });
  })
);

// ── signed-in viewer ────────────────────────────────────────────────────────

const me: ExpressRouter = Router();
me.use(authenticate);

// GET /api/transit/me — coins, pass, today's free unlocks.
me.get(
  "/",
  asyncHandler(async (req: AuthedRequest, res) => ok(res, await walletSummary(req.user!.id)))
);

// POST /api/transit/me/daily-bonus
me.post(
  "/daily-bonus",
  asyncHandler(async (req: AuthedRequest, res) => {
    const given = await claimDailyBonus(req.user!.id);
    ok(res, { given, ...(await walletSummary(req.user!.id)) });
  })
);

// POST /api/transit/me/ad-reward — coins for a rewarded ad Google confirmed.
me.post(
  "/ad-reward",
  asyncHandler(async (req: AuthedRequest, res) => {
    const r = await claimAdReward(req.user!.id);
    ok(res, { given: r.given, ...(await walletSummary(req.user!.id)) });
  })
);

// GET /api/transit/me/history — coins in and out.
me.get(
  "/history",
  asyncHandler(async (req: AuthedRequest, res) => {
    const { rows } = await query(
      `SELECT l.id, l.delta, l.reason, l.source, l.note, l.created_at, v.title AS episode_title
         FROM coin_ledger l LEFT JOIN videos v ON v.id = l.video_id
        WHERE l.user_id = $1 ORDER BY l.created_at DESC LIMIT 100`,
      [req.user!.id]
    );
    ok(res, rows);
  })
);

// POST /api/transit/me/unlock { videoId, method: "coins" | "ad" }
me.post(
  "/unlock",
  validateBody(z.object({ videoId: z.string().uuid(), method: z.enum(["coins", "ad"]) }).strict()),
  asyncHandler(async (req: AuthedRequest, res) => {
    const { videoId, method } = req.body as { videoId: string; method: "coins" | "ad" };
    await requireVideo(videoId);
    const result = method === "coins" ? await unlockWithCoins(req.user!.id, videoId) : await unlockWithAd(req.user!.id, videoId);
    ok(res, result);
  })
);

// POST /api/transit/me/checkout { item: "coins_600" | "pass_weekly" | "pass_monthly" }
// Web purchases (Stripe). The phone apps buy through Apple and Google instead.
me.post(
  "/checkout",
  validateBody(z.object({ item: z.string().max(40) }).strict()),
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!stripeEnabled) throw badRequest("Payments are not set up yet", "STRIPE_DISABLED");
    const item = (req.body as { item: string }).item;
    const userId = req.user!.id;
    const back = env.TRANSIT_SITE_URL.replace(/\/$/, "");
    const pack = coinPackById(item);
    if (pack) {
      const session = await createCheckout({
        mode: "payment",
        customer_email: req.user!.email,
        client_reference_id: userId,
        line_items: [{
          quantity: 1,
          price_data: {
            currency: "usd",
            unit_amount: pack.cents,
            product_data: { name: `${pack.coins + pack.bonus} Transit TV coins` },
          },
        }],
        metadata: { kind: "transit_coins", userId, pack: pack.id },
        success_url: `${back}/wallet?bought=coins`,
        cancel_url: `${back}/wallet`,
      });
      return ok(res, { url: session.url });
    }
    const plan = item.replace(/^pass_/, "") as TransitPassPlan;
    if (!item.startsWith("pass_") || !(plan in TRANSIT.pass)) throw badRequest("Unknown item", "UNKNOWN_ITEM");
    const session = await createCheckout({
      mode: "subscription",
      customer_email: req.user!.email,
      client_reference_id: userId,
      line_items: [{ price: await priceIdFor(TRANSIT.pass[plan].lookupKey), quantity: 1 }],
      metadata: { kind: "transit_pass", userId, plan },
      subscription_data: { metadata: { kind: "transit_pass", userId, plan } },
      success_url: `${back}/wallet?bought=pass`,
      cancel_url: `${back}/wallet`,
    });
    ok(res, { url: session.url });
  })
);

router.use("/me", me);

// ── callbacks from the ad network and the app stores ────────────────────────

// GET /api/transit/admob-ssv — AdMob confirms a rewarded ad was watched.
// The app sets the user id and, as custom data, the episode it is for.
router.get(
  "/admob-ssv",
  asyncHandler(async (req, res) => {
    const raw = req.originalUrl.split("?")[1] ?? "";
    // AdMob checks the URL with an unsigned request when it is first set up.
    if (!raw.includes("signature=")) return void res.status(200).send("ok");
    const reward = await verifyAdmobCallback(raw);
    if (!reward) throw unauthorized("Invalid signature");
    if (!isUuid(reward.userId)) return void res.status(200).send("ok");
    const videoId = reward.customData && isUuid(reward.customData) ? reward.customData : null;
    await query(
      `INSERT INTO ad_rewards (transaction_id, user_id, video_id)
       SELECT $1, $2, $3 WHERE EXISTS (SELECT 1 FROM users WHERE id = $2)
       ON CONFLICT (transaction_id) DO NOTHING`,
      [reward.transactionId, reward.userId, videoId]
    );
    res.status(200).send("ok");
  })
);

function sameSecret(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * The password RevenueCat sends in its Authorization header. REVENUECAT_WEBHOOK_AUTH
 * wins when set; otherwise the server makes one once and keeps it in
 * network_settings, and a super admin copies it from Admin → Transit TV.
 */
async function revenueCatSecret(create: boolean): Promise<string | null> {
  if (env.REVENUECAT_WEBHOOK_AUTH) return env.REVENUECAT_WEBHOOK_AUTH;
  const found = await query<{ value: string }>("SELECT value FROM network_settings WHERE key = 'revenuecat_webhook_auth'");
  if (found.rows[0]) return found.rows[0].value;
  if (!create) return null;
  const fresh = randomBytes(32).toString("base64url");
  await query(
    `INSERT INTO network_settings (key, value, updated_at) VALUES ('revenuecat_webhook_auth', $1, NOW())
     ON CONFLICT (key) DO NOTHING`,
    [fresh]
  );
  return revenueCatSecret(false);
}

// POST /api/transit/revenuecat — App Store and Google Play purchases.
router.post(
  "/revenuecat",
  asyncHandler(async (req, res) => {
    const expected = await revenueCatSecret(false);
    if (!expected) throw badRequest("In-app purchases are not set up yet", "RC_DISABLED");
    if (!sameSecret(req.headers.authorization ?? "", expected)) throw unauthorized();
    const event = (req.body as { event?: RevenueCatEvent })?.event;
    if (!event?.type) throw badRequest("No event");
    const did = await handleRevenueCatEvent(event);
    logger.info({ type: event.type, product: event.product_id, did }, "transit: RevenueCat");
    ok(res, { did });
  })
);

// ── network staff ───────────────────────────────────────────────────────────

const admin: ExpressRouter = Router();
admin.use(authenticate, requireRole("channel_manager"));

// GET /api/transit/admin/overview — money and activity, last 30 days and all time.
admin.get(
  "/overview",
  asyncHandler(async (_req, res) => {
    const [money, unlocks, passes, wallets, shows] = await Promise.all([
      query(
        `SELECT source,
                COALESCE(SUM(amount_cents) FILTER (WHERE created_at > NOW() - interval '30 days'), 0)::int AS cents_30d,
                COALESCE(SUM(amount_cents), 0)::int AS cents_all,
                COUNT(*) FILTER (WHERE created_at > NOW() - interval '30 days')::int AS purchases_30d
           FROM coin_ledger WHERE reason = 'purchase' GROUP BY source`
      ),
      query(
        `SELECT method, COUNT(*) FILTER (WHERE created_at > NOW() - interval '30 days')::int AS n_30d, COUNT(*)::int AS n_all
           FROM episode_unlocks GROUP BY method`
      ),
      query(
        `SELECT plan, source, COUNT(*)::int AS active FROM transit_passes
          WHERE status NOT IN ('revoked', 'refunded') AND current_period_end > NOW() GROUP BY plan, source`
      ),
      query(`SELECT COUNT(*)::int AS wallets, COALESCE(SUM(balance), 0)::int AS coins_outstanding FROM coin_wallets`),
      query(
        `SELECT s.id, s.title, s.slug, s.transit_category AS category,
                (SELECT COUNT(*)::int FROM episode_unlocks u JOIN videos v ON v.id = u.video_id
                  WHERE v.show_id = s.id AND u.created_at > NOW() - interval '30 days') AS unlocks_30d,
                (SELECT COALESCE(SUM(u.coins), 0)::int FROM episode_unlocks u JOIN videos v ON v.id = u.video_id
                  WHERE v.show_id = s.id AND u.created_at > NOW() - interval '30 days') AS coins_30d
           FROM shows s WHERE s.transit_category IS NOT NULL
          ORDER BY coins_30d DESC, unlocks_30d DESC LIMIT 20`
      ),
    ]);
    ok(res, { purchases: money.rows, unlocks: unlocks.rows, passes: passes.rows, ...wallets.rows[0], topShows: shows.rows });
  })
);

// GET /api/transit/admin/shows — every show on the network, with its Transit settings.
admin.get(
  "/shows",
  asyncHandler(async (req, res) => {
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    const { rows } = await query(
      `SELECT s.id, s.title, s.slug, s.status, s.poster_url, s.transit_category, s.free_episodes, s.coin_price,
              s.featured_rank, s.tags, s.genres, s.hidden_gem, c.name AS channel_name,
              (SELECT COUNT(*)::int FROM videos v WHERE v.show_id = s.id AND v.status = 'ready') AS episode_count,
              (SELECT COUNT(*)::int FROM videos v WHERE v.show_id = s.id AND v.status = 'ready' AND v.is_vertical IS NOT TRUE) AS not_vertical
         FROM shows s JOIN channels c ON c.id = s.channel_id
        WHERE ($1 = '' OR s.title ILIKE '%' || $1 || '%' OR c.name ILIKE '%' || $1 || '%')
        ORDER BY (s.transit_category IS NULL), s.featured_rank NULLS LAST, s.title
        LIMIT 500`,
      [q]
    );
    ok(res, { shows: rows, categories: TRANSIT.categories, genres: TRANSIT.genres, defaults: { freeEpisodes: TRANSIT.defaultFreeEpisodes, coinPrice: TRANSIT.defaultCoinPrice } });
  })
);

// PATCH /api/transit/admin/shows/:id { category?, freeEpisodes?, coinPrice?, featuredRank? }
// category null takes the show out of the app; freeEpisodes null makes it all free.
admin.patch(
  "/shows/:id",
  validateBody(
    z.object({
      category: z.enum(["drama", "motivation", "business", "cooking", "faith"]).nullable().optional(),
      freeEpisodes: z.number().int().min(0).max(500).nullable().optional(),
      coinPrice: z.number().int().min(1).max(1000).optional(),
      featuredRank: z.number().int().min(1).max(999).nullable().optional(),
      tags: z.array(z.string().trim().min(1).max(30)).max(12).optional(),
      hiddenGem: z.boolean().optional(),
      genres: z.array(z.string()).max(4).optional(),
    }).strict()
  ),
  asyncHandler(async (req, res) => {
    if (!isUuid(req.params.id)) throw notFound("Show not found");
    const b = req.body as {
      category?: string | null; freeEpisodes?: number | null; coinPrice?: number; featuredRank?: number | null;
      tags?: string[]; hiddenGem?: boolean; genres?: string[];
    };
    const sets: string[] = [];
    const vals: unknown[] = [req.params.id];
    const set = (col: string, v: unknown) => {
      vals.push(v);
      sets.push(`${col} = $${vals.length}`);
    };
    if (b.category !== undefined) set("transit_category", b.category);
    if (b.freeEpisodes !== undefined) set("free_episodes", b.freeEpisodes);
    if (b.coinPrice !== undefined) set("coin_price", b.coinPrice);
    if (b.featuredRank !== undefined) set("featured_rank", b.featuredRank);
    // Tags read as typed ("Second Chances"); the same tag twice is kept once.
    if (b.tags !== undefined) set("tags", [...new Map(b.tags.map((t) => [t.toLowerCase(), t.replace(/\s+/g, " ")])).values()]);
    if (b.hiddenGem !== undefined) set("hidden_gem", b.hiddenGem);
    if (b.genres !== undefined) {
      const bad = b.genres.filter((g) => !GENRE_IDS.has(g));
      if (bad.length) throw badRequest(`Unknown genre: ${bad.join(", ")}`);
      set("genres", [...new Set(b.genres)]);
    }
    if (!sets.length) throw badRequest("Nothing to update");
    const { rows } = await query(
      `UPDATE shows SET ${sets.join(", ")}, updated_at = NOW() WHERE id = $1
       RETURNING id, title, slug, transit_category, free_episodes, coin_price, featured_rank, tags, genres, hidden_gem`,
      vals
    );
    if (!rows[0]) throw notFound("Show not found");
    ok(res, rows[0]);
  })
);

// GET /api/transit/admin/store-setup — what to paste into RevenueCat's webhook
// settings. Super admins only; makes the webhook password the first time.
admin.get(
  "/store-setup",
  requireRole("super_admin"),
  asyncHandler(async (_req, res) => {
    const authorization = await revenueCatSecret(true);
    res.setHeader("Cache-Control", "no-store");
    ok(res, {
      webhookUrl: "https://app.influencetvnetwork.com/api/transit/revenuecat",
      authorization,
      fromEnv: !!env.REVENUECAT_WEBHOOK_AUTH,
    });
  })
);

// POST /api/transit/admin/grant { email, coins, note } — give (or, negative, take) coins.
admin.post(
  "/grant",
  requireRole("super_admin"),
  validateBody(
    z.object({
      email: z.string().trim().email(),
      coins: z.number().int().min(-100000).max(100000).refine((n) => n !== 0, "Coins can't be zero"),
      note: z.string().trim().min(2).max(500),
    }).strict()
  ),
  asyncHandler(async (req: AuthedRequest, res) => {
    const b = req.body as { email: string; coins: number; note: string };
    const u = await query<{ id: string }>("SELECT id FROM users WHERE lower(email) = lower($1)", [b.email]);
    if (!u.rows[0]) throw notFound("No viewer with that email");
    await creditCoins({
      userId: u.rows[0].id,
      delta: b.coins,
      reason: b.coins > 0 ? "grant" : "refund",
      source: "admin",
      note: b.note,
      createdBy: req.user!.id,
    });
    ok(res, await walletSummary(u.rows[0].id));
  })
);

// GET /api/transit/admin/ledger?email= — recent coin activity.
admin.get(
  "/ledger",
  asyncHandler(async (req, res) => {
    const email = typeof req.query.email === "string" ? req.query.email.trim() : "";
    const { rows } = await query(
      `SELECT l.id, l.delta, l.reason, l.source, l.amount_cents, l.note, l.created_at,
              u.email, u.display_name, v.title AS episode_title
         FROM coin_ledger l JOIN users u ON u.id = l.user_id
         LEFT JOIN videos v ON v.id = l.video_id
        WHERE ($1 = '' OR lower(u.email) = lower($1))
        ORDER BY l.created_at DESC LIMIT 200`,
      [email]
    );
    ok(res, rows);
  })
);

router.use("/admin", admin);

export default router;
