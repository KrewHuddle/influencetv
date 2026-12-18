/**
 * The network admin's dashboard: what's watched, on which channels and shows,
 * on which devices, and the money coming in, for Influence TV and Transit TV.
 */
import { Router, type Router as ExpressRouter } from "express";
import { query } from "../config/database";
import { authenticate } from "../middleware/auth";
import { requireRole } from "../middleware/requireRole";
import { asyncHandler } from "../utils/asyncHandler";
import { ok } from "../utils/response";
import { MONEY_CATEGORIES, syncMoney } from "../services/moneySync";

const router: ExpressRouter = Router();
router.use(authenticate, requireRole("super_admin"));

const n = (v: unknown) => Number(v ?? 0);
const VIEWER = "COALESCE(w.user_id::text, w.anon_id, w.id::text)";

// GET /api/admin/analytics?days=30&app=all|influence|transit
router.get(
  "/",
  asyncHandler(async (req, res) => {
    const days = Math.min(365, Math.max(1, Number(req.query.days) || 30));
    const app = ["influence", "transit"].includes(String(req.query.app)) ? String(req.query.app) : null;
    const since = `NOW() - INTERVAL '${days} days'`;
    // One failing section shouldn't blank the whole dashboard: it comes back empty
    // and its database error is shown to the admin.
    const errors: Record<string, string> = {};
    // The database has few spare connections: run the sections one after
    // another rather than all at once.
    let chain: Promise<unknown> = Promise.resolve();
    const safe = async <T,>(name: string, run: () => Promise<{ rows: T[] }>): Promise<{ rows: T[] }> => {
      const mine = chain.then(() => run());
      chain = mine.catch(() => undefined);
      try {
        return await mine;
      } catch (e) {
        errors[name] = (e as Error).message;
        return { rows: [] };
      }
    };
    // Watch filter by app; money filter by app.
    const wApp = app ? `AND w.app = '${app}'` : "";
    const mApp = app ? `AND m.app = '${app}'` : "";

    const [
      watch, daily, platforms, channels, shows, videos, moneyTot, moneyCat, moneyDaily,
      content, people, transit, ads, lastSync,
    ] = await Promise.all([
      safe("watch", () => query(
        `SELECT COUNT(DISTINCT ${VIEWER})::int AS viewers, COALESCE(SUM(w.seconds),0)::bigint AS seconds,
                COUNT(*)::int AS sessions
           FROM watch_sessions w WHERE w.started_at > ${since} AND w.seconds > 0 ${wApp}`
      )),
      safe("daily", () => query(
        `SELECT to_char(d, 'YYYY-MM-DD') AS day,
                COALESCE((SELECT SUM(w.seconds) FROM watch_sessions w
                           WHERE w.started_at >= d AND w.started_at < d + INTERVAL '1 day' ${wApp}), 0)::bigint AS seconds,
                COALESCE((SELECT COUNT(DISTINCT ${VIEWER}) FROM watch_sessions w
                           WHERE w.started_at >= d AND w.started_at < d + INTERVAL '1 day' AND w.seconds > 0 ${wApp}), 0)::int AS viewers,
                COALESCE((SELECT SUM(m.network_cents - LEAST(m.refunded_cents, m.network_cents)) FROM money_ledger m
                           WHERE m.created_at >= d AND m.created_at < d + INTERVAL '1 day' ${mApp}), 0)::bigint AS money
           FROM generate_series(date_trunc('day', ${since}) + INTERVAL '1 day', date_trunc('day', NOW()), INTERVAL '1 day') d
          ORDER BY d`
      )),
      safe("platforms", () => query(
        `SELECT w.platform, COUNT(DISTINCT ${VIEWER})::int AS viewers, COALESCE(SUM(w.seconds),0)::bigint AS seconds
           FROM watch_sessions w WHERE w.started_at > ${since} AND w.seconds > 0 ${wApp}
          GROUP BY w.platform ORDER BY seconds DESC`
      )),
      safe("channels", () => query(
        `SELECT c.id, c.name, c.slug, c.mode,
                COALESCE(w.viewers, 0) AS viewers, COALESCE(w.seconds, 0) AS seconds,
                COALESCE(s.peak, 0) AS peak_live, COALESCE(s.avg, 0) AS avg_live,
                COALESCE(a.views, 0) AS ad_views,
                COALESCE(m.money, 0) AS money,
                COALESCE(g.gifts, 0) AS gifts
           FROM channels c
           LEFT JOIN (SELECT w.channel_id, COUNT(DISTINCT ${VIEWER})::int AS viewers, SUM(w.seconds)::bigint AS seconds
                        FROM watch_sessions w WHERE w.started_at > ${since} AND w.seconds > 0 ${wApp}
                       GROUP BY w.channel_id) w ON w.channel_id = c.id
           LEFT JOIN (SELECT channel_id, MAX(viewers) AS peak, ROUND(AVG(viewers), 1) AS avg
                        FROM channel_viewer_samples WHERE at > ${since} GROUP BY channel_id) s ON s.channel_id = c.id
           LEFT JOIN (SELECT COALESCE(CASE WHEN i.context = 'linear' THEN i.ref_id END, v.channel_id) AS channel_id,
                             SUM(i.impressions)::int AS views
                        FROM ad_impressions i LEFT JOIN videos v ON i.context <> 'linear' AND v.id = i.ref_id
                       WHERE i.created_at > ${since} GROUP BY 1) a ON a.channel_id = c.id
           LEFT JOIN (SELECT channel_id, SUM(network_cents - LEAST(refunded_cents, network_cents))::bigint AS money
                        FROM money_ledger m WHERE m.created_at > ${since} AND channel_id IS NOT NULL GROUP BY channel_id) m
                  ON m.channel_id = c.id
           LEFT JOIN (SELECT channel_id, SUM(amount_cents - refunded_cents)::bigint AS gifts
                        FROM donations WHERE status IN ('succeeded', 'refunded') AND created_at > ${since}
                       GROUP BY channel_id) g ON g.channel_id = c.id
          WHERE c.suspended_at IS NULL
          ORDER BY seconds DESC, peak_live DESC, c.name`
      )),
      safe("shows", () => query(
        `SELECT sh.id, sh.title, ch.name AS channel_name, (sh.transit_category IS NOT NULL) AS transit,
                COALESCE(w.viewers, 0) AS viewers, COALESCE(w.seconds, 0) AS seconds,
                w.completion, COALESCE(t.starts, 0) AS transit_starts,
                (SELECT COUNT(*)::int FROM videos v WHERE v.show_id = sh.id AND v.status = 'ready') AS episodes
           FROM shows sh
           LEFT JOIN channels ch ON ch.id = sh.channel_id
           LEFT JOIN (SELECT w.show_id, COUNT(DISTINCT ${VIEWER})::int AS viewers, SUM(w.seconds)::bigint AS seconds,
                             ROUND(100 * AVG(LEAST(1, w.max_position::numeric / NULLIF(w.duration_seconds, 0)))
                                   FILTER (WHERE w.kind = 'vod' AND w.duration_seconds > 0)) AS completion
                        FROM watch_sessions w WHERE w.started_at > ${since} AND w.seconds > 0 ${wApp}
                       GROUP BY w.show_id) w ON w.show_id = sh.id
           LEFT JOIN (SELECT show_id, SUM(views)::int AS starts FROM transit_show_views
                       WHERE day > (NOW() - INTERVAL '${days} days')::date GROUP BY show_id) t ON t.show_id = sh.id
          WHERE ${app === "transit" ? "sh.transit_category IS NOT NULL" : app === "influence" ? "sh.transit_category IS NULL" : "TRUE"}
          ORDER BY seconds DESC, transit_starts DESC, sh.title
          LIMIT 100`
      )),
      safe("videos", () => query(
        `SELECT v.id, v.title, ch.name AS channel_name, COUNT(DISTINCT ${VIEWER})::int AS viewers,
                SUM(w.seconds)::bigint AS seconds,
                ROUND(100 * AVG(LEAST(1, w.max_position::numeric / NULLIF(w.duration_seconds, 0)))
                      FILTER (WHERE w.kind = 'vod' AND w.duration_seconds > 0)) AS completion
           FROM watch_sessions w JOIN videos v ON v.id = w.video_id
           LEFT JOIN channels ch ON ch.id = v.channel_id
          WHERE w.started_at > ${since} AND w.seconds > 0 ${wApp}
          GROUP BY v.id, v.title, ch.name ORDER BY seconds DESC LIMIT 25`
      )),
      safe("moneyTot", () => query(
        `SELECT COALESCE(SUM(amount_cents),0)::bigint AS gross, COALESCE(SUM(refunded_cents),0)::bigint AS refunds,
                COALESCE(SUM(fee_cents),0)::bigint AS fees,
                COALESCE(SUM(network_cents - LEAST(refunded_cents, network_cents)),0)::bigint AS kept,
                COUNT(*)::int AS payments
           FROM money_ledger m WHERE m.created_at > ${since} ${mApp}`
      )),
      safe("moneyCat", () => query(
        `SELECT m.app, m.category, COUNT(*)::int AS payments, SUM(m.amount_cents)::bigint AS gross,
                SUM(m.network_cents - LEAST(m.refunded_cents, m.network_cents))::bigint AS kept
           FROM money_ledger m WHERE m.created_at > ${since} ${mApp}
          GROUP BY m.app, m.category ORDER BY kept DESC`
      )),
      Promise.resolve(null), // daily money is in `daily`
      safe("content", () => query(
        `SELECT
           (SELECT COUNT(*) FROM videos WHERE status = 'ready')::int AS videos_ready,
           (SELECT COALESCE(SUM(duration_seconds), 0) FROM videos WHERE status = 'ready')::bigint AS library_seconds,
           (SELECT COUNT(*) FROM videos WHERE created_at > ${since})::int AS new_uploads,
           (SELECT COUNT(*) FROM channels WHERE suspended_at IS NULL)::int AS channels,
           (SELECT COUNT(*) FROM shows WHERE transit_category IS NULL)::int AS influence_shows,
           (SELECT COUNT(*) FROM shows WHERE transit_category IS NOT NULL)::int AS transit_shows,
           (SELECT COUNT(*) FROM videos v JOIN shows s ON s.id = v.show_id
             WHERE s.transit_category IS NOT NULL AND v.status = 'ready')::int AS transit_episodes`
      )),
      safe("people", () => query(
        `SELECT
           (SELECT COUNT(*) FROM users)::int AS users,
           (SELECT COUNT(*) FROM users WHERE created_at > ${since})::int AS new_users,
           (SELECT COUNT(*) FROM subscriptions WHERE status = 'active')::int AS active_subs,
           (SELECT COUNT(DISTINCT COALESCE(user_id::text, anon_id)) FROM watch_sessions
             WHERE last_seen_at > NOW() - INTERVAL '2 minutes')::int AS watching_now`
      )),
      safe("transit", () => query(
        `SELECT
           (SELECT COUNT(*) FROM transit_passes WHERE current_period_end > NOW() AND status IN ('active', 'trialing'))::int AS active_passes,
           (SELECT COUNT(*) FROM episode_unlocks WHERE created_at > ${since} AND method = 'coins')::int AS coin_unlocks,
           (SELECT COUNT(*) FROM episode_unlocks WHERE created_at > ${since} AND method = 'ad')::int AS ad_unlocks,
           (SELECT COALESCE(SUM(views), 0) FROM transit_show_views WHERE day > (NOW() - INTERVAL '${days} days')::date)::int AS episode_starts`
      )),
      safe("ads", () => query(
        `SELECT COALESCE(SUM(impressions), 0)::int AS views, COALESCE(SUM(revenue_cents), 0)::bigint AS revenue
           FROM ad_impressions WHERE created_at > ${since}`
      )),
      safe("lastSync", () => query("SELECT MAX(synced_at) AS t FROM money_ledger")),
    ]);
    void moneyDaily;

    const w = watch.rows[0] ?? {};
    const one = (r: { rows: Record<string, unknown>[] }) => r.rows[0] ?? {};
    ok(res, {
      days,
      app: app ?? "all",
      watch: {
        viewers: n(w.viewers),
        hours: Math.round(n(w.seconds) / 36) / 100,
        sessions: n(w.sessions),
        avgMinutesPerViewer: n(w.viewers) ? Math.round(n(w.seconds) / 60 / n(w.viewers)) : 0,
      },
      daily: daily.rows.map((r) => ({
        day: r.day, hours: Math.round(n(r.seconds) / 36) / 100, viewers: n(r.viewers), moneyCents: n(r.money),
      })),
      platforms: platforms.rows.map((r) => ({ platform: r.platform, viewers: n(r.viewers), hours: Math.round(n(r.seconds) / 36) / 100 })),
      channels: channels.rows.map((r) => ({
        id: r.id, name: r.name, slug: r.slug, mode: r.mode, viewers: n(r.viewers),
        hours: Math.round(n(r.seconds) / 36) / 100, peakLive: n(r.peak_live), avgLive: n(r.avg_live),
        adViews: n(r.ad_views), moneyCents: n(r.money), giftsCents: n(r.gifts),
      })),
      shows: shows.rows.map((r) => ({
        id: r.id, title: r.title, channel: r.channel_name, transit: r.transit, viewers: n(r.viewers),
        hours: Math.round(n(r.seconds) / 36) / 100,
        avgMinutes: n(r.viewers) ? Math.round(n(r.seconds) / 60 / n(r.viewers)) : 0,
        completion: r.completion == null ? null : n(r.completion), starts: n(r.transit_starts), episodes: n(r.episodes),
      })),
      videos: videos.rows.map((r) => ({
        id: r.id, title: r.title, channel: r.channel_name, viewers: n(r.viewers),
        hours: Math.round(n(r.seconds) / 36) / 100, completion: r.completion == null ? null : n(r.completion),
      })),
      money: {
        grossCents: n(one(moneyTot).gross), refundsCents: n(one(moneyTot).refunds),
        stripeFeesCents: n(one(moneyTot).fees), keptCents: n(one(moneyTot).kept), payments: n(one(moneyTot).payments),
        byCategory: moneyCat.rows.map((r) => ({
          app: r.app, category: r.category,
          label: MONEY_CATEGORIES[r.category as keyof typeof MONEY_CATEGORIES] ?? r.category,
          payments: n(r.payments), grossCents: n(r.gross), keptCents: n(r.kept),
        })),
        lastSyncedAt: one(lastSync).t ?? null,
      },
      content: Object.fromEntries(Object.entries(one(content)).map(([k, v]) => [k, n(v)])),
      people: Object.fromEntries(Object.entries(one(people)).map(([k, v]) => [k, n(v)])),
      transit: Object.fromEntries(Object.entries(one(transit)).map(([k, v]) => [k, n(v)])),
      errors,
      ads: { views: n(one(ads).views), revenueCents: n(one(ads).revenue) },
    });
  })
);

// POST /api/admin/analytics/sync-money — pull Stripe payments now.
router.post(
  "/sync-money",
  asyncHandler(async (req, res) => {
    const saved = await syncMoney({ full: req.query.full === "1" });
    ok(res, { saved });
  })
);

export default router;
