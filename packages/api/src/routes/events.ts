import { randomBytes } from "crypto";
import { Router, type Router as ExpressRouter, type Response } from "express";
import type { PoolClient } from "pg";
import { query, transaction } from "../config/database";
import { authenticate, optionalAuth } from "../middleware/auth";
import { asyncHandler } from "../utils/asyncHandler";
import { ok } from "../utils/response";
import { badRequest, forbidden, notFound } from "../middleware/errorHandler";
import { haggleChannelId, isApprovedSeller, showInWindow, SHOW_HOLD_MINUTES } from "../services/haggleTv";
import { eventPath, eventUrl, notifyAdminsEventRequested, notifyEventDecision } from "../services/haggleEvents";
import {
  cleanRunOfShow,
  eventIcs,
  eventPhase,
  eventPromoText,
  eventSlug,
  googleCalendarUrl,
} from "../services/haggleEventsLogic";
import type { AuthedRequest, AuthUser } from "../types";

/**
 * Haggle TV events: launch nights and other special live selling nights, set
 * up like an Eventbrite event. The network creates events itself (live at
 * once) or approves the ones approved sellers ask for. People RSVP free and get
 * reminders (services/haggleEvents). Approving an event books the host's show
 * on the Haggle TV channel, so the stage is held for them on the night.
 */
const router: ExpressRouter = Router();

const isAdmin = (u?: AuthUser) => u?.role === "super_admin";
const isUuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);
const str = (v: unknown, max: number): string | null =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;
const httpsOrPath = (v: unknown): string | null => {
  const s = str(v, 1000);
  if (!s) return null;
  if (s.startsWith("/")) return s;
  try {
    return new URL(s).protocol === "https:" ? s : null;
  } catch {
    return null;
  }
};
const KINDS = ["launch", "showcase", "special"] as const;
const SELLER_NAME = "COALESCE(u.seller_business_name, u.display_name, u.username)";

interface EventRow {
  id: string;
  slug: string;
  title: string;
  tagline: string | null;
  description: string | null;
  cover_url: string | null;
  kind: string;
  starts_at: Date;
  ends_at: Date;
  status: string;
  decline_reason: string | null;
  run_of_show: unknown;
  featured: boolean;
  created_by: string;
  live_shop_id: string | null;
  channel_slug: string | null;
  channel_name: string | null;
  rsvp_count: number;
}

const EVENT_COLS = `e.id, e.slug, e.title, e.tagline, e.description, e.cover_url, e.kind, e.starts_at, e.ends_at, e.status,
  e.decline_reason, e.run_of_show, e.featured, e.created_by, e.live_shop_id, c.slug AS channel_slug, c.name AS channel_name,
  (SELECT COUNT(*)::int FROM haggle_event_rsvps r WHERE r.event_id = e.id) AS rsvp_count`;
const EVENT_FROM = `haggle_events e LEFT JOIN channels c ON c.id = e.channel_id`;

/** Featured sellers of these events, host first. */
async function sellersOf(ids: string[]) {
  if (!ids.length) return [];
  const { rows } = await query<{ eventId: string; id: string; name: string; avatarUrl: string | null; role: string; blurb: string | null }>(
    `SELECT s.event_id AS "eventId", u.id, ${SELLER_NAME} AS name, u.avatar_url AS "avatarUrl", s.role, s.blurb
       FROM haggle_event_sellers s JOIN users u ON u.id = s.seller_id
      WHERE s.event_id = ANY($1::uuid[])
      ORDER BY (s.role = 'host') DESC, s.sort, name`,
    [ids]
  );
  return rows;
}

/** What a list of events looks like to the public (cards). */
async function cards(rows: EventRow[]) {
  const sellers = await sellersOf(rows.map((r) => r.id));
  return rows.map((e) => ({
    id: e.id,
    slug: e.slug,
    title: e.title,
    tagline: e.tagline,
    coverUrl: e.cover_url,
    kind: e.kind,
    startsAt: e.starts_at,
    endsAt: e.ends_at,
    phase: eventPhase(new Date(e.starts_at), new Date(e.ends_at)),
    featured: e.featured,
    rsvpCount: e.rsvp_count,
    channelSlug: e.channel_slug,
    path: eventPath(e.slug),
    sellers: sellers.filter((s) => s.eventId === e.id).map(({ eventId: _e, ...s }) => s),
  }));
}

/** Upcoming and live public events, soonest first (also used by the home pages). */
export async function upcomingEvents(limit = 20) {
  const { rows } = await query<EventRow>(
    `SELECT ${EVENT_COLS} FROM ${EVENT_FROM}
      WHERE e.status = 'approved' AND e.ends_at > NOW()
      ORDER BY e.featured DESC, e.starts_at ASC LIMIT $1`,
    [limit]
  );
  return cards(rows);
}

async function eventBySlugOrId(key: string): Promise<EventRow | null> {
  const { rows } = await query<EventRow>(
    `SELECT ${EVENT_COLS} FROM ${EVENT_FROM} WHERE ${isUuid(key) ? "e.id = $1" : "e.slug = $1"}`,
    [key]
  );
  return rows[0] ?? null;
}

/** Can this user see or change this event? */
async function canManage(user: AuthUser | undefined, e: EventRow): Promise<boolean> {
  if (!user) return false;
  if (isAdmin(user) || e.created_by === user.id) return true;
  const { rows } = await query("SELECT 1 FROM haggle_event_sellers WHERE event_id = $1 AND seller_id = $2 AND role = 'host'", [e.id, user.id]);
  return rows.length > 0;
}

// ─────────────────────────── public ───────────────────────────

// GET /api/events?scope=upcoming|past
router.get(
  "/",
  asyncHandler(async (req, res) => {
    if (req.query.scope === "past") {
      const { rows } = await query<EventRow>(
        `SELECT ${EVENT_COLS} FROM ${EVENT_FROM}
          WHERE e.status = 'approved' AND e.ends_at <= NOW() ORDER BY e.starts_at DESC LIMIT 30`
      );
      return ok(res, { events: await cards(rows) });
    }
    ok(res, { events: await upcomingEvents(40) });
  })
);

// GET /api/events/manage — admins: every event (requests first). Sellers: the
// events they asked for or host.
router.get(
  "/manage",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    const admin = isAdmin(req.user);
    const { rows } = await query<EventRow>(
      `SELECT ${EVENT_COLS} FROM ${EVENT_FROM}
        WHERE $1 OR e.created_by = $2
           OR EXISTS (SELECT 1 FROM haggle_event_sellers s WHERE s.event_id = e.id AND s.seller_id = $2)
        ORDER BY (e.status = 'requested') DESC, (e.ends_at > NOW()) DESC, e.starts_at ASC
        LIMIT 200`,
      [admin, req.user!.id]
    );
    const base = await cards(rows);
    ok(res, {
      isAdmin: admin,
      canRequest: admin || (await isApprovedSeller(req.user!.id)),
      events: base.map((c, i) => ({ ...c, status: rows[i].status, declineReason: rows[i].decline_reason, mine: rows[i].created_by === req.user!.id })),
    });
  })
);

// GET /api/events/:key (slug or id)
router.get(
  "/:key",
  optionalAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const e = await eventBySlugOrId(req.params.key);
    if (!e) throw notFound("Event not found");
    const manager = await canManage(req.user, e);
    if (e.status !== "approved" && !manager) throw notFound("Event not found");
    const [card] = await cards([e]);
    const products = await query(
      `SELECT p.id, p.title, p.thumbnail_url AS "thumbnailUrl", p.base_price_cents AS "priceCents",
              p.compare_at_price_cents AS "compareAtPriceCents", p.is_digital AS "isDigital", p.kind,
              p.affiliate_network AS "affiliateNetwork", p.book_id AS "bookId", p.seller_id AS "sellerId",
              p.status, ep.note
         FROM haggle_event_products ep JOIN products p ON p.id = ep.product_id
        WHERE ep.event_id = $1 ${manager ? "" : "AND p.status = 'approved'"}
        ORDER BY ep.sort, p.title`,
      [e.id]
    );
    const rsvp = req.user
      ? (await query("SELECT 1 FROM haggle_event_rsvps WHERE event_id = $1 AND user_id = $2", [e.id, req.user.id])).rows.length > 0
      : false;
    const url = eventUrl(e.slug);
    const start = new Date(e.starts_at);
    const end = new Date(e.ends_at);
    ok(res, {
      event: {
        ...card,
        description: e.description,
        runOfShow: cleanRunOfShow(e.run_of_show),
        status: manager ? e.status : undefined,
        declineReason: manager ? e.decline_reason : undefined,
        channelName: e.channel_name,
        url,
        calendar: {
          google: googleCalendarUrl({ title: e.title, tagline: e.tagline, startsAt: start, endsAt: end, url }),
          ics: `/api/events/${e.slug}/calendar.ics`,
        },
        shareText: eventPromoText({ title: e.title, tagline: e.tagline, startsAt: start, url, sellers: card.sellers.map((s) => s.name) }),
      },
      products: products.rows,
      rsvped: rsvp,
      canManage: manager,
    });
  })
);

// GET /api/events/:key/calendar.ics
router.get(
  "/:key/calendar.ics",
  asyncHandler(async (req, res: Response) => {
    const e = await eventBySlugOrId(req.params.key);
    if (!e || e.status !== "approved") throw notFound("Event not found");
    res.setHeader("Content-Type", "text/calendar; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${e.slug}.ics"`);
    res.send(eventIcs({ id: e.id, title: e.title, tagline: e.tagline, startsAt: new Date(e.starts_at), endsAt: new Date(e.ends_at), url: eventUrl(e.slug) }));
  })
);

// POST /api/events/:key/rsvp — free; reminders the day before, an hour before and at the start.
router.post(
  "/:key/rsvp",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    const e = await eventBySlugOrId(req.params.key);
    if (!e || e.status !== "approved") throw notFound("Event not found");
    if (new Date(e.ends_at) <= new Date()) throw badRequest("This event is over");
    await query("INSERT INTO haggle_event_rsvps (event_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [e.id, req.user!.id]);
    const n = await query<{ n: number }>("SELECT COUNT(*)::int AS n FROM haggle_event_rsvps WHERE event_id = $1", [e.id]);
    ok(res, { rsvped: true, rsvpCount: n.rows[0].n });
  })
);

// DELETE /api/events/:key/rsvp
router.delete(
  "/:key/rsvp",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    const e = await eventBySlugOrId(req.params.key);
    if (!e) throw notFound("Event not found");
    await query("DELETE FROM haggle_event_rsvps WHERE event_id = $1 AND user_id = $2", [e.id, req.user!.id]);
    const n = await query<{ n: number }>("SELECT COUNT(*)::int AS n FROM haggle_event_rsvps WHERE event_id = $1", [e.id]);
    ok(res, { rsvped: false, rsvpCount: n.rows[0].n });
  })
);

// ─────────────────────── create, edit, approve ───────────────────────

interface EventBody {
  title?: string;
  tagline?: string;
  description?: string;
  coverUrl?: string;
  kind?: string;
  startsAt?: string;
  endsAt?: string;
  durationMinutes?: number;
  runOfShow?: unknown;
  featured?: boolean;
  /** Host and guests. Sellers asking for an event are always its host. */
  sellers?: Array<{ sellerId: string; role?: "host" | "guest"; blurb?: string }>;
  products?: Array<{ productId: string; note?: string }>;
}

function times(b: EventBody, current?: { starts: Date; ends: Date }): { starts: Date; ends: Date } {
  const starts = b.startsAt !== undefined ? new Date(b.startsAt) : current?.starts;
  if (!starts || Number.isNaN(+starts)) throw badRequest("Pick a start date and time");
  let ends: Date | undefined;
  if (b.endsAt !== undefined) ends = new Date(b.endsAt);
  else if (b.durationMinutes !== undefined) ends = new Date(+starts + Math.round(Number(b.durationMinutes)) * 60_000);
  else if (current) ends = new Date(+starts + (+current.ends - +current.starts));
  else ends = new Date(+starts + 90 * 60_000);
  if (!ends || Number.isNaN(+ends) || ends <= starts) throw badRequest("The end must be after the start");
  if (+ends - +starts > 12 * 3600_000) throw badRequest("Events can run up to 12 hours");
  return { starts, ends };
}

/** Replace an event's sellers and products, checking what the caller may add. */
async function setLineup(
  c: PoolClient,
  eventId: string,
  user: AuthUser,
  b: EventBody,
  hostId: string
): Promise<void> {
  if (b.sellers !== undefined) {
    const list = (Array.isArray(b.sellers) ? b.sellers : []).filter((s) => isUuid(s?.sellerId)).slice(0, 12);
    // A seller asking is always the host; the network picks any host.
    let host = isAdmin(user) ? list.find((s) => s.role === "host")?.sellerId ?? list[0]?.sellerId ?? hostId : hostId;
    if (!host) host = user.id;
    const ids = [...new Set([host, ...list.map((s) => s.sellerId)])];
    const found = await c.query<{ id: string }>(
      `SELECT id FROM users WHERE id = ANY($1::uuid[]) AND COALESCE(seller_status, '') <> 'suspended'`,
      [ids]
    );
    if (found.rows.length !== ids.length) throw badRequest("One of the featured sellers wasn't found");
    await c.query("DELETE FROM haggle_event_sellers WHERE event_id = $1", [eventId]);
    for (const [i, id] of ids.entries()) {
      const blurb = str(list.find((s) => s.sellerId === id)?.blurb, 500);
      await c.query(
        "INSERT INTO haggle_event_sellers (event_id, seller_id, role, blurb, sort) VALUES ($1,$2,$3,$4,$5)",
        [eventId, id, id === host ? "host" : "guest", blurb, i]
      );
    }
  }
  if (b.products !== undefined) {
    const list = (Array.isArray(b.products) ? b.products : []).filter((p) => isUuid(p?.productId)).slice(0, 40);
    if (list.length) {
      // Only things the featured sellers sell (the network may add anything).
      const okRows = await c.query<{ id: string }>(
        `SELECT p.id FROM products p
          WHERE p.id = ANY($1::uuid[]) AND ($2 OR p.seller_id IN (SELECT seller_id FROM haggle_event_sellers WHERE event_id = $3))`,
        [list.map((p) => p.productId), isAdmin(user), eventId]
      );
      if (okRows.rows.length !== new Set(list.map((p) => p.productId)).size) {
        throw badRequest("Only products from the featured sellers can be added");
      }
    }
    await c.query("DELETE FROM haggle_event_products WHERE event_id = $1", [eventId]);
    for (const [i, p] of list.entries()) {
      await c.query(
        "INSERT INTO haggle_event_products (event_id, product_id, note, sort) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING",
        [eventId, p.productId, str(p.note, 200), i]
      );
    }
  }
}

// POST /api/events — the network (live at once) or an approved seller (sent for approval).
router.post(
  "/",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    const admin = isAdmin(req.user);
    if (!admin && !(await isApprovedSeller(req.user!.id))) throw forbidden("Only approved Haggle TV sellers can ask for an event");
    const b = req.body as EventBody;
    const title = str(b.title, 200);
    if (!title) throw badRequest("Event title required");
    const { starts, ends } = times(b);
    if (starts < new Date(Date.now() - 5 * 60_000)) throw badRequest("Pick a time in the future");
    const kind = KINDS.includes(b.kind as (typeof KINDS)[number]) ? b.kind : "launch";
    const channelId = await haggleChannelId();
    const id = await transaction(async (c) => {
      const r = await c.query<{ id: string }>(
        `INSERT INTO haggle_events
           (slug, title, tagline, description, cover_url, kind, starts_at, ends_at, channel_id, status,
            run_of_show, featured, created_by, approved_by, approved_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`,
        [
          eventSlug(title, randomBytes(4).toString("hex")), title, str(b.tagline, 300), str(b.description, 10000),
          httpsOrPath(b.coverUrl), kind, starts, ends, channelId, admin ? "approved" : "requested",
          JSON.stringify(cleanRunOfShow(b.runOfShow)), admin && Boolean(b.featured), req.user!.id,
          admin ? req.user!.id : null, admin ? new Date() : null,
        ]
      );
      // Every event has a host: the seller who asked, or the one the network picked (else the network itself).
      await setLineup(c, r.rows[0].id, req.user!, { products: [], sellers: [], ...b }, req.user!.id);
      return r.rows[0].id;
    });
    if (admin) await bookHostShow(id).catch(() => undefined);
    else {
      const me = await query<{ n: string }>(`SELECT ${SELLER_NAME} AS n FROM users u WHERE u.id = $1`, [req.user!.id]);
      await notifyAdminsEventRequested(id, title, me.rows[0]?.n ?? "A seller").catch(() => undefined);
    }
    const e = await eventBySlugOrId(id);
    ok(res, { event: { id, slug: e!.slug, status: e!.status, path: eventPath(e!.slug) } }, 201);
  })
);

// PATCH /api/events/:id — the network: anything. The seller who asked: details,
// lineup and run of show; changing the title or time of an approved event
// sends it back for approval.
router.patch(
  "/:id",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    const e = await eventBySlugOrId(req.params.id);
    if (!e) throw notFound("Event not found");
    if (!(await canManage(req.user, e))) throw forbidden("Not your event");
    if (e.status === "cancelled") throw badRequest("This event was cancelled");
    const admin = isAdmin(req.user);
    const b = req.body as EventBody;
    const sets: string[] = [];
    const vals: unknown[] = [];
    const set = (col: string, v: unknown) => {
      vals.push(v);
      sets.push(`${col} = $${vals.length + 1}`);
    };
    let bigChange = false;
    if ("title" in b) {
      const t = str(b.title, 200);
      if (!t) throw badRequest("Event title can't be empty");
      if (t !== e.title) bigChange = true;
      set("title", t);
    }
    if ("tagline" in b) set("tagline", str(b.tagline, 300));
    if ("description" in b) set("description", str(b.description, 10000));
    if ("coverUrl" in b) set("cover_url", httpsOrPath(b.coverUrl));
    if ("kind" in b && KINDS.includes(b.kind as (typeof KINDS)[number])) set("kind", b.kind);
    if ("runOfShow" in b) set("run_of_show", JSON.stringify(cleanRunOfShow(b.runOfShow)));
    if ("startsAt" in b || "endsAt" in b || "durationMinutes" in b) {
      const t = times(b, { starts: new Date(e.starts_at), ends: new Date(e.ends_at) });
      if (+t.starts !== +new Date(e.starts_at) || +t.ends !== +new Date(e.ends_at)) bigChange = true;
      set("starts_at", t.starts);
      set("ends_at", t.ends);
    }
    if ("featured" in b) {
      if (!admin) throw forbidden("Only the network can feature an event");
      set("featured", Boolean(b.featured));
    }
    // A declined request that's changed goes back for approval; so does an
    // approved one whose title or time a seller changes.
    if (!admin && (e.status === "declined" || (e.status === "approved" && bigChange))) {
      set("status", "requested");
      set("decline_reason", null);
    }
    await transaction(async (c) => {
      if (sets.length) await c.query(`UPDATE haggle_events SET ${sets.join(", ")}, updated_at = NOW() WHERE id = $1`, [e.id, ...vals]);
      if (b.sellers !== undefined || b.products !== undefined) {
        const host = await c.query<{ seller_id: string }>("SELECT seller_id FROM haggle_event_sellers WHERE event_id = $1 AND role = 'host'", [e.id]);
        await setLineup(c, e.id, req.user!, b, host.rows[0]?.seller_id ?? e.created_by);
      }
    });
    const fresh = await eventBySlugOrId(e.id);
    if (fresh?.status === "approved") await bookHostShow(e.id).catch(() => undefined);
    if (fresh?.status === "requested" && e.status !== "requested") {
      await notifyAdminsEventRequested(e.id, fresh.title, "A seller").catch(() => undefined);
    }
    ok(res, { success: true, status: fresh?.status });
  })
);

// POST /api/events/:id/approve (the network)
router.post(
  "/:id/approve",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!isAdmin(req.user)) throw forbidden("Only the network approves events");
    const e = await eventBySlugOrId(req.params.id);
    if (!e) throw notFound("Event not found");
    if (e.status === "cancelled") throw badRequest("This event was cancelled");
    await query(
      "UPDATE haggle_events SET status='approved', decline_reason=NULL, approved_by=$2, approved_at=NOW(), updated_at=NOW() WHERE id=$1",
      [e.id, req.user!.id]
    );
    const booked = await bookHostShow(e.id).catch((err: Error) => err.message);
    await notifyEventDecision(e.id).catch(() => undefined);
    ok(res, { success: true, ...(typeof booked === "string" ? { warning: booked } : {}) });
  })
);

// POST /api/events/:id/decline { reason } (the network)
router.post(
  "/:id/decline",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!isAdmin(req.user)) throw forbidden("Only the network approves events");
    const e = await eventBySlugOrId(req.params.id);
    if (!e) throw notFound("Event not found");
    await query("UPDATE haggle_events SET status='declined', decline_reason=$2, updated_at=NOW() WHERE id=$1", [
      e.id,
      str((req.body as { reason?: string }).reason, 500),
    ]);
    await releaseHostShow(e);
    await notifyEventDecision(e.id).catch(() => undefined);
    ok(res, { success: true });
  })
);

// POST /api/events/:id/cancel (the network or the seller who asked)
router.post(
  "/:id/cancel",
  authenticate,
  asyncHandler(async (req: AuthedRequest, res) => {
    const e = await eventBySlugOrId(req.params.id);
    if (!e) throw notFound("Event not found");
    if (!(await canManage(req.user, e))) throw forbidden("Not your event");
    await query("UPDATE haggle_events SET status='cancelled', updated_at=NOW() WHERE id=$1", [e.id]);
    await releaseHostShow(e);
    ok(res, { success: true });
  })
);

/**
 * Book (or move) the host's show on the event's channel, so the Haggle TV stage
 * is held for them, their lined-up auctions have a home and their followers are
 * alerted when they go live. Throws a readable message if another seller's
 * show is already booked at that time.
 */
async function bookHostShow(eventId: string): Promise<void> {
  const { rows } = await query<{ id: string; title: string; tagline: string | null; starts_at: Date; channel_id: string | null; live_shop_id: string | null; host: string | null; status: string }>(
    `SELECT e.id, e.title, e.tagline, e.starts_at, e.channel_id, e.live_shop_id, e.status,
            (SELECT seller_id FROM haggle_event_sellers s WHERE s.event_id = e.id AND s.role = 'host') AS host
       FROM haggle_events e WHERE e.id = $1`,
    [eventId]
  );
  const e = rows[0];
  if (!e || e.status !== "approved" || !e.host || !e.channel_id) return;
  if (new Date(e.starts_at) < new Date()) return;
  const at = new Date(e.starts_at);
  const clash = await showInWindow(e.host, new Date(+at - (SHOW_HOLD_MINUTES - 1) * 60_000), new Date(+at + SHOW_HOLD_MINUTES * 60_000));
  if (clash) throw new Error(`${clash.seller_name ?? "Another seller"} has Haggle TV booked then; move one of the two`);
  if (e.live_shop_id) {
    await query(
      `UPDATE live_shops SET host_id = $2, title = $3, starts_at = $4, description = $5
        WHERE id = $1 AND status = 'scheduled'`,
      [e.live_shop_id, e.host, e.title.slice(0, 255), e.starts_at, e.tagline?.slice(0, 500) ?? null]
    );
    return;
  }
  const shop = await query<{ id: string }>(
    `INSERT INTO live_shops (channel_id, host_id, title, starts_at, description) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [e.channel_id, e.host, e.title.slice(0, 255), e.starts_at, e.tagline?.slice(0, 500) ?? null]
  );
  await query("UPDATE haggle_events SET live_shop_id = $2 WHERE id = $1", [e.id, shop.rows[0].id]);
}

/** Let go of a declined or cancelled event's booked show (if it hasn't started). */
async function releaseHostShow(e: EventRow): Promise<void> {
  if (!e.live_shop_id) return;
  await query("UPDATE live_shops SET status = 'cancelled' WHERE id = $1 AND status = 'scheduled'", [e.live_shop_id]);
  await query("UPDATE haggle_events SET live_shop_id = NULL WHERE id = $1", [e.id]);
}

export default router;
