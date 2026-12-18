import { Router, type Router as ExpressRouter } from "express";
import { query } from "../config/database";
import { authenticate } from "../middleware/auth";
import type { AuthedRequest } from "../types";
import { requireFeature } from "../services/planLimits";
import { asyncHandler } from "../utils/asyncHandler";
import { ok } from "../utils/response";
import { badRequest, forbidden, notFound } from "../middleware/errorHandler";
import { getChannelAccess, isNetworkStaff, isUuid } from "../middleware/channelAccess";
import {
  campaignShares,
  sendStripeInvoice,
  sharePercent,
  sponsorshipShares,
  stripeReady,
  type ChannelShare,
} from "../services/adBilling";

/**
 * Ad sales: advertisers, flat sponsorships, pay-per-view campaigns and the
 * invoices for both. Network staff work across everything; a channel's team
 * works inside its own channel (pass `channelId`).
 */
const router: ExpressRouter = Router();
router.use(authenticate);

/** A channel's team sells its own sponsors from Channel Pro up (staff always can). */
async function sellsSponsors(req: AuthedRequest, channelId: string | null): Promise<void> {
  if (channelId && !isNetworkStaff(req.user!)) await requireFeature(channelId, "sponsors");
}

/** Resolve who is asking and for which channel. Null channel = whole network (staff only). */
async function scope(req: AuthedRequest, raw: unknown): Promise<string | null> {
  const channelId = typeof raw === "string" && raw ? raw : null;
  if (!channelId) {
    if (!isNetworkStaff(req.user!)) throw forbidden("Pick a channel you manage");
    return null;
  }
  if (!isUuid(channelId)) throw notFound("Channel not found");
  if (!(await getChannelAccess(req.user!, channelId))) throw forbidden("You don't manage this channel");
  return channelId;
}

const cents = (v: unknown, label: string, min = 1): number => {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n) || n < min) throw badRequest(`${label} must be at least $${(min / 100).toFixed(2)}`, "BAD_AMOUNT");
  return n;
};
const day = (v: unknown, label: string, required = true): string | null => {
  if (!v && !required) return null;
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw badRequest(`${label} must be a date`, "BAD_DATE");
  return v;
};

/** The advertiser, if the asker may use it in this scope. */
async function advertiserFor(id: unknown, channelId: string | null) {
  if (!isUuid(id)) throw badRequest("Pick an advertiser", "NO_ADVERTISER");
  const { rows } = await query<{
    id: string; name: string; email: string; channel_id: string | null; stripe_customer_id: string | null;
  }>("SELECT id, name, email, channel_id, stripe_customer_id FROM advertisers WHERE id = $1", [id]);
  const a = rows[0];
  // A channel may only use the advertisers it brought in.
  if (!a || (channelId && a.channel_id !== channelId)) throw badRequest("Pick an advertiser", "NO_ADVERTISER");
  return a;
}

async function readyVideo(id: unknown, channelId: string | null): Promise<string> {
  if (!isUuid(id)) throw badRequest("Pick the ad video", "NO_VIDEO");
  const { rows } = await query<{ id: string; channel_id: string | null }>(
    "SELECT id, channel_id FROM videos WHERE id = $1 AND status = 'ready'",
    [id]
  );
  if (!rows[0] || (channelId && rows[0].channel_id !== channelId)) {
    throw badRequest("That video isn’t ready to air", "NO_VIDEO");
  }
  return rows[0].id;
}

// GET /api/adsales/overview?channelId= — everything the Ads screen shows.
router.get(
  "/overview",
  asyncHandler(async (req: AuthedRequest, res) => {
    const ch = await scope(req, req.query.channelId);
    const [advertisers, sponsorships, campaigns, invoices, channels, drafts] = await Promise.all([
      query(
        `SELECT a.id, a.name, a.contact_name, a.email, a.phone, a.channel_id, c.name AS channel_name
           FROM advertisers a LEFT JOIN channels c ON c.id = a.channel_id
          WHERE ($1::uuid IS NULL OR a.channel_id = $1) ORDER BY a.name`,
        [ch]
      ),
      query(
        `SELECT s.id, s.title, s.amount_cents, s.billing, s.start_date, s.end_date, s.is_active,
                s.channel_id, c.name AS channel_name, a.id AS advertiser_id, a.name AS advertiser_name,
                (s.campaign_id IS NOT NULL) AS has_spot,
                (s.stripe_subscription_id IS NOT NULL) AS auto_billed,
                (SELECT COUNT(*)::int FROM ad_invoices i
                  WHERE i.kind = 'sponsorship' AND i.ref_id = s.id AND i.status <> 'void') AS invoices_sent,
                (SELECT to_char(MAX(i.period_start), 'YYYY-MM') FROM ad_invoices i
                  WHERE i.kind = 'sponsorship' AND i.ref_id = s.id AND i.status <> 'void') AS last_month_invoiced
           FROM sponsorships s JOIN advertisers a ON a.id = s.advertiser_id
           LEFT JOIN channels c ON c.id = s.channel_id
          WHERE ($1::uuid IS NULL OR s.channel_id = $1) ORDER BY s.created_at DESC`,
        [ch]
      ),
      query(
        `SELECT p.id, p.advertiser_name, p.advertiser_id, p.cpm_cents, p.budget_cents, p.is_active,
                p.impressions_served, p.impressions_billed, p.channel_id, c.name AS channel_name,
                v.title AS video_title,
                CASE WHEN p.self_serve THEN 0
                     ELSE (p.cpm_cents::bigint * (p.impressions_served - p.impressions_billed) / 1000) END AS unbilled_cents,
                p.self_serve, p.review_status, p.paid_cents
           FROM ad_campaigns p LEFT JOIN channels c ON c.id = p.channel_id
           LEFT JOIN videos v ON v.id = p.video_id
          WHERE NOT p.is_sponsor_spot AND ($1::uuid IS NULL OR p.channel_id = $1)
          ORDER BY p.created_at DESC`,
        [ch]
      ),
      query<{ channel_shares: ChannelShare[] }>(
        `SELECT i.id, i.kind, i.description, i.amount_cents, i.status, i.hosted_url, i.due_date,
                i.sent_at, i.paid_at, i.shares_paid_out_at, i.channel_shares, i.impressions,
                a.name AS advertiser_name
           FROM ad_invoices i JOIN advertisers a ON a.id = i.advertiser_id
          WHERE ($1::uuid IS NULL OR i.channel_id = $1
                 OR i.channel_shares @> jsonb_build_array(jsonb_build_object('channelId', $1::text)))
          ORDER BY i.created_at DESC LIMIT 200`,
        [ch]
      ),
      query<{ id: string; name: string; is_paying: boolean; ad_share_percent: number | null }>(
        `SELECT id, name, is_paying, ad_share_percent FROM channels
          WHERE ($1::uuid IS NULL OR id = $1) ORDER BY created_at`,
        [ch]
      ),
      query(
        `SELECT d.id, d.kind, d.ref_id, d.month, d.note, d.created_at, a.name AS advertiser_name, a.email AS advertiser_email,
                COALESCE(s.title, 'Views so far') AS title,
                COALESCE(s.amount_cents, p.cpm_cents::bigint * (p.impressions_served - p.impressions_billed) / 1000)::int AS amount_cents
           FROM ad_invoice_drafts d
           LEFT JOIN sponsorships s ON d.kind = 'sponsorship' AND s.id = d.ref_id
           LEFT JOIN ad_campaigns p ON d.kind = 'campaign' AND p.id = d.ref_id
           JOIN advertisers a ON a.id = COALESCE(s.advertiser_id, p.advertiser_id)
          WHERE d.status = 'waiting' AND ($1::uuid IS NULL OR COALESCE(s.channel_id, p.channel_id) = $1)
          ORDER BY d.created_at`,
        [ch]
      ),
    ]);

    // What each channel has earned and is still owed, from paid invoices.
    const owed = new Map<string, { earned: number; unpaid: number; pending: number }>();
    for (const inv of invoices.rows as unknown as {
      status: string; shares_paid_out_at: string | null; channel_shares: ChannelShare[];
    }[]) {
      for (const s of inv.channel_shares ?? []) {
        const o = owed.get(s.channelId) ?? { earned: 0, unpaid: 0, pending: 0 };
        if (inv.status === "paid") {
          o.earned += s.cents;
          if (!inv.shares_paid_out_at) o.unpaid += s.cents;
        } else if (inv.status === "sent") o.pending += s.cents;
        owed.set(s.channelId, o);
      }
    }
    ok(res, {
      staff: isNetworkStaff(req.user!),
      stripeConnected: stripeReady(),
      advertisers: advertisers.rows,
      sponsorships: sponsorships.rows,
      campaigns: campaigns.rows,
      invoices: invoices.rows,
      invoiceDrafts: drafts.rows,
      channels: channels.rows.map((c) => ({
        ...c,
        share_percent: sharePercent(c),
        ...(owed.get(c.id) ?? { earned: 0, unpaid: 0, pending: 0 }),
      })),
    });
  })
);

// POST /api/adsales/advertisers
router.post(
  "/advertisers",
  asyncHandler(async (req: AuthedRequest, res) => {
    const b = req.body as { name?: string; email?: string; contactName?: string; phone?: string; channelId?: string };
    const ch = await scope(req, b.channelId);
    await sellsSponsors(req, ch);
    const name = (b.name ?? "").trim();
    const email = (b.email ?? "").trim().toLowerCase();
    if (!name) throw badRequest("Enter the advertiser’s name", "NO_NAME");
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw badRequest("Enter a billing email address", "BAD_EMAIL");
    const { rows } = await query(
      `INSERT INTO advertisers (name, contact_name, email, phone, channel_id, created_by)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, name, email`,
      [name.slice(0, 255), b.contactName?.trim().slice(0, 255) || null, email, b.phone?.trim().slice(0, 50) || null, ch, req.user!.id]
    );
    ok(res, { advertiser: rows[0] }, 201);
  })
);

// POST /api/adsales/sponsorships — a flat-price sponsorship, optionally with a spot that airs.
router.post(
  "/sponsorships",
  asyncHandler(async (req: AuthedRequest, res) => {
    const b = req.body as {
      advertiserId?: string; channelId?: string; title?: string; amountCents?: number;
      billing?: string; startDate?: string; endDate?: string; videoId?: string;
      /** Save it switched off, for a person to turn on. */
      draft?: boolean;
    };
    const ch = await scope(req, b.channelId);
    await sellsSponsors(req, ch);
    const adv = await advertiserFor(b.advertiserId, ch);
    const title = (b.title ?? "").trim();
    if (!title) throw badRequest("Say what is being sponsored", "NO_TITLE");
    const amount = cents(b.amountCents, "The price", 100);
    const billing = b.billing === "monthly" ? "monthly" : "one_time";
    const start = day(b.startDate, "The start date")!;
    const end = day(b.endDate, "The end date", false);
    if (end && end < start) throw badRequest("The end date is before the start date", "BAD_DATE");

    let campaignId: string | null = null;
    if (b.videoId) {
      const videoId = await readyVideo(b.videoId, ch);
      const c = await query<{ id: string }>(
        `INSERT INTO ad_campaigns
           (advertiser_name, advertiser_id, video_id, cpm_cents, channel_id, start_date, end_date, is_sponsor_spot, is_active)
         VALUES ($1,$2,$3,0,$4,$5::date,($6::date + 1),true,$7) RETURNING id`,
        [adv.name, adv.id, videoId, ch, start, end, b.draft !== true]
      );
      campaignId = c.rows[0].id;
    }
    const { rows } = await query(
      `INSERT INTO sponsorships
         (advertiser_id, channel_id, title, amount_cents, billing, start_date, end_date, campaign_id, created_by, is_active)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [adv.id, ch, title.slice(0, 255), amount, billing, start, end, campaignId, req.user!.id, b.draft !== true]
    );
    ok(res, { sponsorship: rows[0] }, 201);
  })
);

/** Load a deal and check the asker may act on it. */
async function deal<T extends { channel_id: string | null }>(req: AuthedRequest, sql: string, id: string): Promise<T> {
  if (!isUuid(id)) throw notFound("Not found");
  const { rows } = await query<T>(sql, [id]);
  const d = rows[0];
  if (!d) throw notFound("Not found");
  if (d.channel_id ? !(await getChannelAccess(req.user!, d.channel_id)) : !isNetworkStaff(req.user!)) {
    throw forbidden("You don't manage this");
  }
  return d;
}

// PATCH /api/adsales/sponsorships/:id — end it (or turn it back on).
router.patch(
  "/sponsorships/:id",
  asyncHandler(async (req: AuthedRequest, res) => {
    const s = await deal<{ channel_id: string | null; campaign_id: string | null }>(
      req, "SELECT channel_id, campaign_id FROM sponsorships WHERE id = $1", req.params.id
    );
    const on = Boolean((req.body as { isActive?: boolean }).isActive);
    await query("UPDATE sponsorships SET is_active = $2 WHERE id = $1", [req.params.id, on]);
    if (s.campaign_id) await query("UPDATE ad_campaigns SET is_active = $2 WHERE id = $1", [s.campaign_id, on]);
    ok(res, { isActive: on });
  })
);

// POST /api/adsales/sponsorships/:id/invoice — email the invoice.
// One-time: once. Monthly: one per calendar month (`month` = YYYY-MM, default this month).
router.post(
  "/sponsorships/:id/invoice",
  asyncHandler(async (req: AuthedRequest, res) => {
    const s = await deal<{
      id: string; channel_id: string | null; advertiser_id: string; title: string;
      amount_cents: number; billing: string; start_date: string; stripe_subscription_id: string | null;
    }>(
      req,
      `SELECT id, channel_id, advertiser_id, title, amount_cents, billing, stripe_subscription_id,
              to_char(start_date, 'YYYY-MM-DD') AS start_date
         FROM sponsorships WHERE id = $1`,
      req.params.id
    );
    // Bought on the Advertise page: Stripe already bills it every month.
    if (s.stripe_subscription_id) {
      throw badRequest("This sponsor pays automatically each month, so there is nothing to invoice", "AUTO_BILLED");
    }
    const adv = await advertiserFor(s.advertiser_id, null);
    let periodStart = s.start_date;
    let periodEnd: string | null = null;
    let label = s.title;
    if (s.billing === "monthly") {
      const month = String((req.body as { month?: string }).month ?? new Date().toISOString().slice(0, 7));
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw badRequest("Pick a month", "BAD_MONTH");
      const [y, m] = month.split("-").map(Number);
      periodStart = `${month}-01`;
      periodEnd = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
      label = `${s.title} (${new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" })})`;
    }
    const dup = await query(
      `SELECT 1 FROM ad_invoices WHERE kind = 'sponsorship' AND ref_id = $1 AND status <> 'void'
          AND ($2::text = 'one_time' OR period_start = $3::date)`,
      [s.id, s.billing, periodStart]
    );
    if (dup.rowCount) {
      throw badRequest(
        s.billing === "monthly" ? "That month was already invoiced" : "This sponsorship was already invoiced",
        "ALREADY_INVOICED"
      );
    }
    const shares = await sponsorshipShares(s.channel_id, s.amount_cents);
    const sent = await sendStripeInvoice({
      advertiser: adv,
      description: `Sponsorship: ${label}`,
      amountCents: s.amount_cents,
      metadata: { kind: "sponsorship", refId: s.id },
    });
    const { rows } = await query(
      `INSERT INTO ad_invoices
         (advertiser_id, kind, ref_id, channel_id, description, amount_cents, channel_shares,
          period_start, period_end, stripe_invoice_id, hosted_url, due_date, created_by)
       VALUES ($1,'sponsorship',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id, hosted_url`,
      [adv.id, s.id, s.channel_id, `Sponsorship: ${label}`, s.amount_cents, JSON.stringify(shares),
       periodStart, periodEnd, sent.stripeInvoiceId, sent.hostedUrl, sent.dueDate, req.user!.id]
    );
    await settleDraft("sponsorship", s.id, s.billing === "monthly" ? periodStart.slice(0, 7) : "");
    ok(res, { invoice: rows[0], sentTo: adv.email }, 201);
  })
);

// POST /api/adsales/campaigns — a pay-per-view campaign.
router.post(
  "/campaigns",
  asyncHandler(async (req: AuthedRequest, res) => {
    const b = req.body as {
      advertiserId?: string; channelId?: string; videoId?: string; cpmCents?: number;
      budgetCents?: number; startDate?: string; endDate?: string;
      /** Save it switched off, for a person to turn on. */
      draft?: boolean;
    };
    const ch = await scope(req, b.channelId);
    await sellsSponsors(req, ch);
    const adv = await advertiserFor(b.advertiserId, ch);
    const videoId = await readyVideo(b.videoId, ch);
    const cpm = cents(b.cpmCents, "The rate per 1,000 views", 100);
    const budget = b.budgetCents ? cents(b.budgetCents, "The budget", 100) : null;
    const start = day(b.startDate, "The start date", false);
    const end = day(b.endDate, "The end date", false);
    const { rows } = await query(
      `INSERT INTO ad_campaigns
         (advertiser_name, advertiser_id, video_id, cpm_cents, budget_cents, channel_id, start_date, end_date, is_active)
       VALUES ($1,$2,$3,$4,$5,$6,$7::date,($8::date + 1),$9) RETURNING id`,
      [adv.name, adv.id, videoId, cpm, budget, ch, start, end, b.draft !== true]
    );
    ok(res, { campaign: rows[0] }, 201);
  })
);

// PATCH /api/adsales/campaigns/:id — turn it on or off.
router.patch(
  "/campaigns/:id",
  asyncHandler(async (req: AuthedRequest, res) => {
    await deal(req, "SELECT channel_id FROM ad_campaigns WHERE id = $1 AND NOT is_sponsor_spot", req.params.id);
    const on = (req.body as { isActive?: unknown }).isActive;
    if (typeof on !== "boolean") throw badRequest("Say whether it should be on or off");
    await query("UPDATE ad_campaigns SET is_active = $2 WHERE id = $1", [req.params.id, on]);
    ok(res, { isActive: on });
  })
);

// ── invoices prepared for a person to send ──
// Preparing one emails nobody and charges nothing. Sending is the ordinary
// invoice route; it clears the prepared one (see `settleDraft`).

const settleDraft = (kind: "sponsorship" | "campaign", refId: string, month: string) =>
  query("UPDATE ad_invoice_drafts SET status = 'sent' WHERE kind = $1 AND ref_id = $2 AND month = $3 AND status = 'waiting'", [kind, refId, month]);

// POST /api/adsales/invoice-drafts { kind, refId, month?, note? }
router.post(
  "/invoice-drafts",
  asyncHandler(async (req: AuthedRequest, res) => {
    const b = req.body as { kind?: string; refId?: string; month?: string; note?: string };
    const refId = String(b.refId ?? "");
    let month = "";
    let amountCents: number;
    if (b.kind === "sponsorship") {
      const s = await deal<{ channel_id: string | null; billing: string; amount_cents: number; stripe_subscription_id: string | null }>(
        req, "SELECT channel_id, billing, amount_cents, stripe_subscription_id FROM sponsorships WHERE id = $1", refId
      );
      if (s.stripe_subscription_id) throw badRequest("This sponsor pays automatically each month, so there is nothing to invoice", "AUTO_BILLED");
      if (s.billing === "monthly") {
        month = String(b.month ?? new Date().toISOString().slice(0, 7));
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw badRequest("Pick a month, like 2026-12", "BAD_MONTH");
      }
      const dup = await query(
        `SELECT 1 FROM ad_invoices WHERE kind = 'sponsorship' AND ref_id = $1 AND status <> 'void'
            AND ($2 = '' OR to_char(period_start, 'YYYY-MM') = $2)`,
        [refId, month]
      );
      if (dup.rowCount) throw badRequest(month ? "That month was already invoiced" : "This sponsorship was already invoiced", "ALREADY_INVOICED");
      amountCents = s.amount_cents;
    } else if (b.kind === "campaign") {
      const c = await deal<{ channel_id: string | null; advertiser_id: string | null; unbilled: string }>(
        req,
        `SELECT channel_id, advertiser_id, (cpm_cents::bigint * (impressions_served - impressions_billed) / 1000) AS unbilled
           FROM ad_campaigns WHERE id = $1 AND NOT is_sponsor_spot AND NOT self_serve`,
        refId
      );
      if (!c.advertiser_id) throw badRequest("Add an advertiser with a billing email to this campaign first", "NO_ADVERTISER");
      amountCents = Number(c.unbilled);
      if (amountCents < 100) throw badRequest("There is less than $1.00 of views to bill so far", "TOO_SMALL");
    } else throw badRequest("kind must be sponsorship or campaign");
    const { rows } = await query<{ id: string }>(
      `INSERT INTO ad_invoice_drafts (kind, ref_id, month, note, created_by) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (kind, ref_id, month) WHERE status = 'waiting' DO UPDATE SET note = COALESCE(EXCLUDED.note, ad_invoice_drafts.note)
       RETURNING id`,
      [b.kind, refId, month, b.note?.trim().slice(0, 500) || null, req.user!.id]
    );
    ok(res, { draftId: rows[0].id, amountCents }, 201);
  })
);

// DELETE /api/adsales/invoice-drafts/:id — don't send it.
router.delete(
  "/invoice-drafts/:id",
  asyncHandler(async (req: AuthedRequest, res) => {
    await deal(
      req,
      `SELECT COALESCE(s.channel_id, p.channel_id) AS channel_id FROM ad_invoice_drafts d
         LEFT JOIN sponsorships s ON d.kind = 'sponsorship' AND s.id = d.ref_id
         LEFT JOIN ad_campaigns p ON d.kind = 'campaign' AND p.id = d.ref_id
        WHERE d.id = $1 AND d.status = 'waiting'`,
      req.params.id
    );
    await query("UPDATE ad_invoice_drafts SET status = 'dismissed' WHERE id = $1 AND status = 'waiting'", [req.params.id]);
    ok(res, { dismissed: true });
  })
);

// POST /api/adsales/campaigns/:id/invoice — bill the views served since the last invoice.
router.post(
  "/campaigns/:id/invoice",
  asyncHandler(async (req: AuthedRequest, res) => {
    const c = await deal<{
      id: string; channel_id: string | null; advertiser_id: string | null; advertiser_name: string | null;
      cpm_cents: number; impressions_served: number; impressions_billed: number;
    }>(
      req,
      `SELECT id, channel_id, advertiser_id, advertiser_name, cpm_cents, impressions_served, impressions_billed
         FROM ad_campaigns WHERE id = $1 AND NOT is_sponsor_spot AND NOT self_serve`,
      req.params.id
    );
    if (!c.advertiser_id) throw badRequest("Add an advertiser with a billing email to this campaign first", "NO_ADVERTISER");
    const adv = await advertiserFor(c.advertiser_id, null);
    const views = c.impressions_served - c.impressions_billed;
    const amount = Math.floor((c.cpm_cents * views) / 1000);
    if (amount < 100) throw badRequest("There is less than $1.00 of views to bill so far", "TOO_SMALL");
    const last = await query<{ sent_at: Date }>(
      "SELECT sent_at FROM ad_invoices WHERE kind = 'campaign' AND ref_id = $1 AND status <> 'void' ORDER BY sent_at DESC LIMIT 1",
      [c.id]
    );
    const shares = await campaignShares(c.id, last.rows[0]?.sent_at ?? null, amount);
    const description = `Advertising: ${views.toLocaleString("en-US")} views at $${(c.cpm_cents / 100).toFixed(2)} per 1,000`;
    const sent = await sendStripeInvoice({
      advertiser: adv, description, amountCents: amount, metadata: { kind: "campaign", refId: c.id },
    });
    const { rows } = await query(
      `INSERT INTO ad_invoices
         (advertiser_id, kind, ref_id, channel_id, description, amount_cents, channel_shares, impressions,
          period_end, stripe_invoice_id, hosted_url, due_date, created_by)
       VALUES ($1,'campaign',$2,$3,$4,$5,$6,$7,CURRENT_DATE,$8,$9,$10,$11) RETURNING id, hosted_url`,
      [adv.id, c.id, c.channel_id, description, amount, JSON.stringify(shares), views,
       sent.stripeInvoiceId, sent.hostedUrl, sent.dueDate, req.user!.id]
    );
    await query("UPDATE ad_campaigns SET impressions_billed = impressions_billed + $2 WHERE id = $1", [c.id, views]);
    await settleDraft("campaign", c.id, "");
    ok(res, { invoice: rows[0], sentTo: adv.email }, 201);
  })
);

// PATCH /api/adsales/channels/:id/plan — staff: paying or not, and an optional custom share.
router.patch(
  "/channels/:id/plan",
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!isNetworkStaff(req.user!)) throw forbidden("Network staff only");
    if (!isUuid(req.params.id)) throw notFound("Channel not found");
    const b = req.body as { isPaying?: boolean; adSharePercent?: number | null };
    const pct = b.adSharePercent === null || b.adSharePercent === undefined ? null : Math.round(Number(b.adSharePercent));
    if (pct !== null && !(pct >= 0 && pct <= 100)) throw badRequest("The share must be between 0 and 100", "BAD_SHARE");
    const { rows } = await query<{ id: string; is_paying: boolean; ad_share_percent: number | null }>(
      `UPDATE channels SET is_paying = COALESCE($2, is_paying), ad_share_percent = $3
        WHERE id = $1 RETURNING id, is_paying, ad_share_percent`,
      [req.params.id, typeof b.isPaying === "boolean" ? b.isPaying : null, pct]
    );
    if (!rows[0]) throw notFound("Channel not found");
    ok(res, { channel: { ...rows[0], share_percent: sharePercent(rows[0]) } });
  })
);

// POST /api/adsales/invoices/:id/paid-out — staff: the channels were paid their share.
router.post(
  "/invoices/:id/paid-out",
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!isNetworkStaff(req.user!)) throw forbidden("Network staff only");
    if (!isUuid(req.params.id)) throw notFound("Not found");
    const r = await query(
      "UPDATE ad_invoices SET shares_paid_out_at = NOW() WHERE id = $1 AND status = 'paid' AND shares_paid_out_at IS NULL",
      [req.params.id]
    );
    if (!r.rowCount) throw badRequest("Only a paid invoice can be marked paid out, once", "NOT_PAYABLE");
    ok(res, { success: true });
  })
);

export default router;
