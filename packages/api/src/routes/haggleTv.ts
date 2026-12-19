import { Router, type Router as ExpressRouter } from "express";
import { query } from "../config/database";
import { authenticate, optionalAuth } from "../middleware/auth";
import { asyncHandler } from "../utils/asyncHandler";
import { ok } from "../utils/response";
import { AppError, badRequest, forbidden, notFound } from "../middleware/errorHandler";
import {
  MAX_MINUTES,
  SETUP_MINUTES,
  StageBusy,
  currentSession,
  endSession,
  haggleChannelId,
  isApprovedSeller,
  takeStage,
  type StageSession,
} from "../services/haggleTv";
import type { AuthedRequest } from "../types";
import { payoutsNeeded, sellerPayoutsReady } from "../services/sellerPayouts";

const router: ExpressRouter = Router();

const clock = (d: Date) =>
  new Date(d).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });

function publicStage(s: StageSession | null, me: string | undefined) {
  if (!s) return null;
  return {
    id: s.id,
    title: s.title,
    sellerName: s.seller_name,
    status: s.status,
    minutes: s.minutes,
    endsAt: s.ends_at,
    // A seller who took the stage must go on air within this time.
    setupUntil: s.status === "setup" ? new Date(+new Date(s.created_at) + SETUP_MINUTES * 60_000) : null,
    liveShopId: s.live_shop_id,
    mine: Boolean(me && s.seller_id === me),
  };
}

// GET /api/haggle-tv — the shared Haggle TV channel: who is on the stage, the
// shows coming up, and whether you can go live.
router.get(
  "/haggle-tv",
  optionalAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const channelId = await haggleChannelId();
    if (!channelId) throw notFound("Haggle TV isn't set up");
    const ch = await query<{ id: string; slug: string; name: string }>("SELECT id, slug, name FROM channels WHERE id = $1", [channelId]);
    const stage = await currentSession();
    const upcoming = await query(
      `SELECT l.id, l.title, l.starts_at, COALESCE(u.seller_business_name, u.display_name, u.username) AS seller_name,
              (l.host_id = $2) AS mine
         FROM live_shops l JOIN users u ON u.id = l.host_id
        WHERE l.channel_id = $1 AND l.status = 'scheduled' AND l.starts_at > NOW() - interval '30 minutes'
          AND l.starts_at < NOW() + interval '7 days'
        ORDER BY l.starts_at LIMIT 20`,
      [channelId, req.user?.id ?? null]
    );
    const me = req.user?.id;
    ok(res, {
      channel: ch.rows[0],
      stage: publicStage(stage, me),
      upcoming: upcoming.rows,
      canGoLive: me ? await isApprovedSeller(me) : false,
      payoutsReady: me ? await sellerPayoutsReady(me) : false,
      maxMinutes: MAX_MINUTES,
    });
  })
);

// POST /api/haggle-tv/stage { title, minutes } — take the stage. You get the
// camera tools and a stream key for this turn; you go on air from the studio.
router.post(
  "/haggle-tv/stage",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    const me = req.user!.id;
    if (!(await isApprovedSeller(me))) throw forbidden("Only approved sellers can go live on Haggle TV. Apply at /sell.");
    if (!(await sellerPayoutsReady(me, { fresh: true }))) throw payoutsNeeded();
    const title = String(req.body?.title ?? "").trim().slice(0, 200);
    const minutes = Math.round(Number(req.body?.minutes));
    if (!title) throw badRequest("Give your show a title");
    if (!(minutes >= 5 && minutes <= MAX_MINUTES)) throw badRequest(`Length must be 5 to ${MAX_MINUTES} minutes`);
    const held = await currentSession();
    if (held?.seller_id === me) {
      ok(res, { stage: publicStage(held, me) });
      return;
    }
    try {
      const s = await takeStage(me, title, minutes);
      ok(res, { stage: publicStage(s, me) }, 201);
    } catch (err) {
      if (err instanceof StageBusy) {
        if (err.show) {
          throw new AppError(
            409,
            `${err.show.seller_name ?? "Another seller"} has a show booked at ${clock(err.show.starts_at)}. Pick a shorter length or go live after it.`,
            "SHOW_BOOKED"
          );
        }
        const h = err.holder;
        const until = h?.ends_at ? ` until ${clock(h.ends_at)}` : "";
        throw new AppError(409, `${h?.seller_name ?? "Another seller"} is on Haggle TV right now${until}. Try again then.`, "STAGE_BUSY");
      }
      throw err;
    }
  })
);

// DELETE /api/haggle-tv/stage — give the stage back (the show ends).
router.delete(
  "/haggle-tv/stage",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    const s = await currentSession();
    if (!s) {
      ok(res, { ended: false });
      return;
    }
    if (s.seller_id !== req.user!.id && req.user!.role !== "super_admin") throw forbidden("It's not your turn on Haggle TV");
    await endSession(s.id, s.seller_id === req.user!.id ? "seller" : "admin");
    ok(res, { ended: true });
  })
);

export default router;
