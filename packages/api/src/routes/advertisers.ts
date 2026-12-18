/**
 * Advertiser self sign-up: a business makes an account, uploads its
 * commercial, picks where it runs (the whole network, one channel or one
 * show), pays up front by card for views, and watches the results.
 *
 * A campaign airs only after the network approves the commercial against the
 * Content Standards. A rejected campaign is refunded in full.
 *
 *   awaiting_payment → (paid) → pending → approved | rejected
 */
import { Router, type Router as ExpressRouter } from "express";
import { z } from "zod";
import { query } from "../config/database";
import { stripe, stripeEnabled, createCheckout } from "../config/stripe";
import { env } from "../config/env";
import { sendEmail } from "../config/email";
import {
  SELF_SERVE_CPM_CENTS,
  SELF_SERVE_MAX_CENTS,
  SELF_SERVE_MIN_CENTS,
  type SelfServeTarget,
} from "../config/pricing";
import { authenticate } from "../middleware/auth";
import { requireRole } from "../middleware/requireRole";
import { badRequest, forbidden, notFound } from "../middleware/errorHandler";
import { asyncHandler } from "../utils/asyncHandler";
import { ok } from "../utils/response";
import { validateBody } from "../utils/validate";
import type { AuthedRequest } from "../types";

const router: ExpressRouter = Router();
const MAX_AD_SECONDS = 62; // :15, :30 and :60 spots, with a little slack

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
const money = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const viewsFor = (cents: number, cpm: number) => Math.floor((cents * 1000) / cpm);

const needStripe = () => {
  if (!stripeEnabled) throw badRequest("Payments are not set up yet", "STRIPE_DISABLED");
};

// GET /api/advertisers/pricing — public: what views cost.
router.get("/pricing", (_req, res) => {
  ok(res, { cpmCents: SELF_SERVE_CPM_CENTS, minCents: SELF_SERVE_MIN_CENTS, maxCents: SELF_SERVE_MAX_CENTS, maxSeconds: 60 });
});

// GET /api/advertisers/targets — public: channels and shows an ad can run on.
router.get(
  "/targets",
  asyncHandler(async (_req, res) => {
    const [channels, shows] = await Promise.all([
      query<{ id: string; name: string; slug: string }>(
        "SELECT id, name, slug FROM channels WHERE suspended_at IS NULL ORDER BY name"
      ),
      query<{ id: string; title: string; channel_id: string; channel_name: string }>(
        `SELECT s.id, s.title, s.channel_id, c.name AS channel_name
           FROM shows s JOIN channels c ON c.id = s.channel_id
          WHERE s.status = 'published' AND c.suspended_at IS NULL
          ORDER BY c.name, s.title`
      ),
    ]);
    ok(res, { channels: channels.rows, shows: shows.rows });
  })
);

router.use(authenticate);

type Advertiser = { id: string; name: string; email: string; contact_name: string | null; phone: string | null };

async function myAdvertiser(userId: string): Promise<Advertiser | null> {
  const { rows } = await query<Advertiser>(
    "SELECT id, name, email, contact_name, phone FROM advertisers WHERE user_id = $1",
    [userId]
  );
  return rows[0] ?? null;
}
async function requireAdvertiser(req: AuthedRequest): Promise<Advertiser> {
  const a = await myAdvertiser(req.user!.id);
  if (!a) throw forbidden("Set up your advertiser account first");
  return a;
}

// POST /api/advertisers/signup — make (or update) my advertiser account.
const signupSchema = z.object({
  businessName: z.string().trim().min(2).max(200),
  contactName: z.string().trim().max(200).optional(),
  phone: z.string().trim().max(40).optional(),
  website: z.string().trim().max(300).optional(),
}).strict();

router.post(
  "/signup",
  validateBody(signupSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    const b = req.body as z.infer<typeof signupSchema>;
    const existing = await myAdvertiser(req.user!.id);
    if (existing) {
      await query(
        `UPDATE advertisers SET name = $2, contact_name = COALESCE($3, contact_name), phone = COALESCE($4, phone)
          WHERE id = $1`,
        [existing.id, b.businessName, b.contactName ?? null, b.phone ?? null]
      );
      ok(res, { advertiserId: existing.id });
      return;
    }
    const { rows } = await query<{ id: string }>(
      `INSERT INTO advertisers (name, contact_name, email, phone, user_id)
       VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [b.businessName, b.contactName ?? null, req.user!.email.toLowerCase(), b.phone ?? null, req.user!.id]
    );
    ok(res, { advertiserId: rows[0].id }, 201);
  })
);

// GET /api/advertisers/me — my account, commercials and campaigns with results.
router.get(
  "/me",
  asyncHandler(async (req: AuthedRequest, res) => {
    const adv = await myAdvertiser(req.user!.id);
    if (!adv) {
      ok(res, { advertiser: null, campaigns: [], commercials: [] });
      return;
    }
    const [campaigns, commercials] = await Promise.all([
      query(
        `SELECT p.id, p.campaign_name AS name, p.review_status, p.review_note, p.is_active,
                p.cpm_cents, p.paid_cents, p.refunded_cents, p.budget_cents,
                p.impressions_served, p.impressions_target, p.created_at,
                CASE WHEN p.show_id IS NOT NULL THEN 'show' WHEN p.channel_id IS NOT NULL THEN 'channel' ELSE 'network' END AS target,
                c.name AS channel_name, s.title AS show_title,
                v.id AS video_id, v.title AS video_title, v.thumbnail_url, v.duration_seconds, v.status AS video_status,
                (p.cpm_cents::bigint * p.impressions_served / 1000)::int AS spent_cents,
                (SELECT COALESCE(SUM(i.impressions), 0)::int FROM ad_impressions i
                  WHERE i.campaign_id = p.id AND i.created_at > NOW() - INTERVAL '7 days') AS views_7d
           FROM ad_campaigns p
           LEFT JOIN channels c ON c.id = p.channel_id
           LEFT JOIN shows s ON s.id = p.show_id
           LEFT JOIN videos v ON v.id = p.video_id
          WHERE p.advertiser_id = $1 AND p.self_serve
          ORDER BY p.created_at DESC`,
        [adv.id]
      ),
      query(
        `SELECT id, title, status, duration_seconds, thumbnail_url, hls_url, created_at
           FROM videos WHERE creator_id = $1 ORDER BY created_at DESC LIMIT 50`,
        [req.user!.id]
      ),
    ]);
    ok(res, { advertiser: adv, campaigns: campaigns.rows, commercials: commercials.rows });
  })
);

// GET /api/advertisers/campaigns/:id/report — views by day and where they aired.
router.get(
  "/campaigns/:id/report",
  asyncHandler(async (req: AuthedRequest, res) => {
    const adv = await requireAdvertiser(req);
    const c = await query("SELECT id FROM ad_campaigns WHERE id = $1 AND advertiser_id = $2", [req.params.id, adv.id]);
    if (!c.rowCount) throw notFound("Campaign not found");
    const [byDay, byChannel] = await Promise.all([
      query(
        `SELECT to_char(date_trunc('day', created_at), 'YYYY-MM-DD') AS day, SUM(impressions)::int AS views
           FROM ad_impressions WHERE campaign_id = $1 AND created_at > NOW() - INTERVAL '30 days'
          GROUP BY 1 ORDER BY 1`,
        [req.params.id]
      ),
      query(
        `SELECT COALESCE(ch.name, vch.name, 'On demand') AS place, SUM(i.impressions)::int AS views
           FROM ad_impressions i
           LEFT JOIN channels ch ON i.context = 'linear' AND ch.id = i.ref_id
           LEFT JOIN videos v ON i.context <> 'linear' AND v.id = i.ref_id
           LEFT JOIN channels vch ON vch.id = v.channel_id
          WHERE i.campaign_id = $1
          GROUP BY 1 ORDER BY 2 DESC LIMIT 20`,
        [req.params.id]
      ),
    ]);
    ok(res, { byDay: byDay.rows, byPlace: byChannel.rows });
  })
);

async function checkoutFor(
  campaignId: string,
  campaignName: string,
  amountCents: number,
  email: string
): Promise<string> {
  const { rows } = await query<{ id: string }>(
    "INSERT INTO ad_campaign_payments (campaign_id, amount_cents) VALUES ($1,$2) RETURNING id",
    [campaignId, amountCents]
  );
  const paymentId = rows[0].id;
  const meta = { kind: "ad_campaign_payment", paymentId, campaignId };
  const description = `Influence TV ad views: ${campaignName}`;
  const session = await createCheckout({
    mode: "payment",
    customer_email: email,
    customer_creation: "always",
    payment_method_types: ["card"],
    billing_address_collection: "required",
    line_items: [
      { quantity: 1, price_data: { currency: "usd", unit_amount: amountCents, product_data: { name: description } } },
    ],
    success_url: `${env.FRONTEND_URL}/advertiser?paid=${campaignId}`,
    cancel_url: `${env.FRONTEND_URL}/advertiser?cancelled=${campaignId}`,
    metadata: meta,
    payment_intent_data: { metadata: meta, description },
  });
  await query("UPDATE ad_campaign_payments SET stripe_checkout_session_id = $1 WHERE id = $2", [session.id, paymentId]);
  return session.url!;
}

// POST /api/advertisers/campaigns — set up a campaign and go to checkout.
const campaignSchema = z.object({
  name: z.string().trim().min(2).max(200),
  videoId: z.string().uuid(),
  target: z.enum(["network", "channel", "show"]),
  channelId: z.string().uuid().optional(),
  showId: z.string().uuid().optional(),
  amountCents: z.number().int().min(SELF_SERVE_MIN_CENTS).max(SELF_SERVE_MAX_CENTS),
}).strict();

router.post(
  "/campaigns",
  validateBody(campaignSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    needStripe();
    const adv = await requireAdvertiser(req);
    const b = req.body as z.infer<typeof campaignSchema>;

    const v = await query<{ id: string; status: string; duration_seconds: number | null }>(
      "SELECT id, status, duration_seconds FROM videos WHERE id = $1 AND creator_id = $2",
      [b.videoId, req.user!.id]
    );
    const video = v.rows[0];
    if (!video) throw notFound("Upload your commercial first");
    if (video.duration_seconds && video.duration_seconds > MAX_AD_SECONDS) {
      throw badRequest("Commercials can be up to 60 seconds", "TOO_LONG");
    }
    const inUse = await query(
      "SELECT 1 FROM ad_campaigns WHERE video_id = $1 AND advertiser_id <> $2",
      [b.videoId, adv.id]
    );
    if (inUse.rowCount) throw forbidden("That video belongs to another advertiser");

    let channelId: string | null = null;
    let showId: string | null = null;
    if (b.target === "channel") {
      if (!b.channelId) throw badRequest("Choose a channel", "NO_CHANNEL");
      const ch = await query("SELECT 1 FROM channels WHERE id = $1 AND suspended_at IS NULL", [b.channelId]);
      if (!ch.rowCount) throw notFound("Channel not found");
      channelId = b.channelId;
    } else if (b.target === "show") {
      if (!b.showId) throw badRequest("Choose a show", "NO_SHOW");
      const sh = await query<{ channel_id: string }>(
        "SELECT channel_id FROM shows WHERE id = $1 AND status = 'published'",
        [b.showId]
      );
      if (!sh.rowCount) throw notFound("Show not found");
      showId = b.showId;
      channelId = sh.rows[0].channel_id;
    }

    const cpm = SELF_SERVE_CPM_CENTS[b.target as SelfServeTarget];
    const { rows } = await query<{ id: string }>(
      `INSERT INTO ad_campaigns
         (advertiser_name, advertiser_id, video_id, channel_id, show_id, cpm_cents,
          budget_cents, impressions_target, is_active, self_serve, review_status, campaign_name)
       VALUES ($1,$2,$3,$4,$5,$6,0,0,FALSE,TRUE,'awaiting_payment',$7) RETURNING id`,
      [adv.name, adv.id, b.videoId, channelId, showId, cpm, b.name]
    );
    const checkoutUrl = await checkoutFor(rows[0].id, b.name, b.amountCents, adv.email);
    ok(res, { campaignId: rows[0].id, checkoutUrl, views: viewsFor(b.amountCents, cpm) }, 201);
  })
);

// POST /api/advertisers/campaigns/:id/add-funds — buy more views.
const fundsSchema = z.object({ amountCents: z.number().int().min(SELF_SERVE_MIN_CENTS).max(SELF_SERVE_MAX_CENTS) }).strict();
router.post(
  "/campaigns/:id/add-funds",
  validateBody(fundsSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    needStripe();
    const adv = await requireAdvertiser(req);
    const { rows } = await query<{ id: string; campaign_name: string | null; review_status: string }>(
      "SELECT id, campaign_name, review_status FROM ad_campaigns WHERE id = $1 AND advertiser_id = $2 AND self_serve",
      [req.params.id, adv.id]
    );
    const c = rows[0];
    if (!c) throw notFound("Campaign not found");
    if (c.review_status === "rejected") throw badRequest("This campaign wasn't approved", "REJECTED");
    const url = await checkoutFor(c.id, c.campaign_name ?? "Campaign", (req.body as { amountCents: number }).amountCents, adv.email);
    ok(res, { checkoutUrl: url });
  })
);

// POST /api/advertisers/campaigns/:id/pause | /resume
for (const action of ["pause", "resume"] as const) {
  router.post(
    `/campaigns/:id/${action}`,
    asyncHandler(async (req: AuthedRequest, res) => {
      const adv = await requireAdvertiser(req);
      const r = await query(
        `UPDATE ad_campaigns SET is_active = $3
          WHERE id = $1 AND advertiser_id = $2 AND self_serve AND review_status = 'approved' RETURNING id`,
        [req.params.id, adv.id, action === "resume"]
      );
      if (!r.rowCount) throw badRequest("Only approved campaigns can be paused or resumed", "NOT_APPROVED");
      ok(res, { active: action === "resume" });
    })
  );
}

// ── Stripe: a campaign payment went through ─────────────────────────────────
export async function completeCampaignPayment(paymentId: string, paymentIntentId: string | null): Promise<void> {
  const { rows } = await query<{ campaign_id: string; amount_cents: number }>(
    `UPDATE ad_campaign_payments SET status = 'paid', paid_at = NOW(), stripe_payment_intent_id = $2
      WHERE id = $1 AND status = 'pending' RETURNING campaign_id, amount_cents`,
    [paymentId, paymentIntentId]
  );
  const p = rows[0];
  if (!p) return; // already counted
  const upd = await query<{ review_status: string; campaign_name: string | null; advertiser_name: string | null; impressions_target: number }>(
    `UPDATE ad_campaigns
        SET paid_cents = paid_cents + $2,
            budget_cents = paid_cents + $2 - refunded_cents,
            impressions_target = ((paid_cents + $2 - refunded_cents)::bigint * 1000 / cpm_cents)::int,
            review_status = CASE WHEN review_status = 'awaiting_payment' THEN 'pending' ELSE review_status END
      WHERE id = $1
      RETURNING review_status, campaign_name, advertiser_name, impressions_target`,
    [p.campaign_id, p.amount_cents]
  );
  const c = upd.rows[0];
  if (c?.review_status === "pending") {
    const admins = await query<{ email: string }>("SELECT email FROM users WHERE role = 'super_admin' AND email IS NOT NULL");
    const link = `${env.FRONTEND_URL}/admin/ad-review`;
    const subject = `New ad to review: ${c.advertiser_name ?? "Advertiser"}`;
    const html = `<p>${esc(c.advertiser_name ?? "An advertiser")} paid ${money(p.amount_cents)} for “${esc(c.campaign_name ?? "a campaign")}”.</p>
<p>Watch the commercial and approve or reject it: <a href="${link}">${link}</a></p>`;
    for (const a of admins.rows) await sendEmail(a.email, subject, html, `${subject}\n${link}`).catch(() => undefined);
  }
}

// ── Network review (super admin) ────────────────────────────────────────────
const admin = Router();
admin.use(requireRole("super_admin"));

// GET /api/advertisers/admin/campaigns?status=pending
admin.get(
  "/campaigns",
  asyncHandler(async (req, res) => {
    const status = typeof req.query.status === "string" ? req.query.status : "pending";
    const { rows } = await query(
      `SELECT p.id, p.campaign_name AS name, p.review_status, p.review_note, p.is_active, p.cpm_cents,
              p.paid_cents, p.refunded_cents, p.impressions_served, p.impressions_target, p.created_at,
              CASE WHEN p.show_id IS NOT NULL THEN 'show' WHEN p.channel_id IS NOT NULL THEN 'channel' ELSE 'network' END AS target,
              c.name AS channel_name, s.title AS show_title,
              a.name AS advertiser_name, a.email AS advertiser_email, a.phone AS advertiser_phone,
              v.id AS video_id, v.title AS video_title, v.hls_url, v.thumbnail_url, v.duration_seconds, v.status AS video_status
         FROM ad_campaigns p
         JOIN advertisers a ON a.id = p.advertiser_id
         LEFT JOIN channels c ON c.id = p.channel_id
         LEFT JOIN shows s ON s.id = p.show_id
         LEFT JOIN videos v ON v.id = p.video_id
        WHERE p.self_serve AND ($1 = 'all' OR p.review_status = $1)
        ORDER BY p.created_at DESC LIMIT 200`,
      [status]
    );
    ok(res, { campaigns: rows });
  })
);

async function emailAdvertiser(campaignId: string, subject: string, html: string): Promise<void> {
  const { rows } = await query<{ email: string }>(
    "SELECT a.email FROM ad_campaigns p JOIN advertisers a ON a.id = p.advertiser_id WHERE p.id = $1",
    [campaignId]
  );
  if (rows[0]) await sendEmail(rows[0].email, subject, html, html.replace(/<[^>]+>/g, "")).catch(() => undefined);
}

// POST /api/advertisers/admin/campaigns/:id/approve
admin.post(
  "/campaigns/:id/approve",
  asyncHandler(async (req, res) => {
    const { rows } = await query<{ video_id: string | null; campaign_name: string | null; impressions_target: number }>(
      `UPDATE ad_campaigns SET review_status = 'approved', review_note = NULL, is_active = TRUE
        WHERE id = $1 AND self_serve AND review_status IN ('pending', 'rejected') AND paid_cents > refunded_cents
        RETURNING video_id, campaign_name, impressions_target`,
      [req.params.id]
    );
    const c = rows[0];
    if (!c) throw badRequest("Only paid campaigns waiting for review can be approved", "NOT_PENDING");
    if (c.video_id) {
      // The commercial was held private while it waited; it can now play as an ad.
      await query(
        `UPDATE videos SET status = 'ready', rejection_reason = NULL, held_for_review = FALSE
          WHERE id = $1 AND status = 'rejected' AND hls_url IS NOT NULL`,
        [c.video_id]
      );
    }
    await emailAdvertiser(
      req.params.id,
      "Your Influence TV ad is approved",
      `<p>“${esc(c.campaign_name ?? "Your campaign")}” is approved and now running, for up to ${c.impressions_target.toLocaleString("en-US")} views.</p>
<p>See how it's doing: <a href="${env.FRONTEND_URL}/advertiser">${env.FRONTEND_URL}/advertiser</a></p>`
    );
    ok(res, { approved: true });
  })
);

/** Refund what a campaign hasn't spent, newest payments first. */
async function refundUnspent(campaignId: string, all: boolean): Promise<number> {
  const { rows } = await query<{ paid_cents: number; refunded_cents: number; spent: string }>(
    `SELECT paid_cents, refunded_cents, (cpm_cents::bigint * impressions_served / 1000) AS spent
       FROM ad_campaigns WHERE id = $1`,
    [campaignId]
  );
  const c = rows[0];
  if (!c) return 0;
  let left = c.paid_cents - c.refunded_cents - (all ? 0 : Math.min(Number(c.spent), c.paid_cents));
  if (left <= 0) return 0;
  const pays = await query<{ id: string; amount_cents: number; stripe_payment_intent_id: string | null }>(
    `SELECT id, amount_cents, stripe_payment_intent_id FROM ad_campaign_payments
      WHERE campaign_id = $1 AND status = 'paid' ORDER BY paid_at DESC`,
    [campaignId]
  );
  let refunded = 0;
  for (const p of pays.rows) {
    if (left <= 0 || !p.stripe_payment_intent_id) continue;
    const amt = Math.min(left, p.amount_cents);
    await stripe.refunds.create({ payment_intent: p.stripe_payment_intent_id, amount: amt, metadata: { campaignId } });
    if (amt === p.amount_cents) await query("UPDATE ad_campaign_payments SET status = 'refunded' WHERE id = $1", [p.id]);
    refunded += amt;
    left -= amt;
  }
  await query(
    `UPDATE ad_campaigns SET refunded_cents = refunded_cents + $2,
            budget_cents = GREATEST(0, paid_cents - refunded_cents - $2),
            impressions_target = (GREATEST(0, paid_cents - refunded_cents - $2)::bigint * 1000 / cpm_cents)::int
      WHERE id = $1`,
    [campaignId, refunded]
  );
  return refunded;
}

// POST /api/advertisers/admin/campaigns/:id/reject {note} — refunds it in full.
admin.post(
  "/campaigns/:id/reject",
  validateBody(z.object({ note: z.string().trim().min(3).max(1000) }).strict()),
  asyncHandler(async (req, res) => {
    const note = (req.body as { note: string }).note;
    const { rows } = await query<{ campaign_name: string | null; impressions_served: number }>(
      `UPDATE ad_campaigns SET review_status = 'rejected', review_note = $2, is_active = FALSE
        WHERE id = $1 AND self_serve AND review_status IN ('pending', 'approved')
        RETURNING campaign_name, impressions_served`,
      [req.params.id, note]
    );
    const c = rows[0];
    if (!c) throw badRequest("That campaign can't be rejected now", "NOT_PENDING");
    const refunded = await refundUnspent(req.params.id, c.impressions_served === 0);
    await emailAdvertiser(
      req.params.id,
      "About your Influence TV ad",
      `<p>We couldn't approve “${esc(c.campaign_name ?? "your campaign")}”.</p><p>${esc(note)}</p>
<p>${refunded ? `${money(refunded)} is on its way back to your card.` : ""} You can upload a new commercial any time at
<a href="${env.FRONTEND_URL}/advertiser">${env.FRONTEND_URL}/advertiser</a>.</p>`
    );
    ok(res, { rejected: true, refundedCents: refunded });
  })
);

// POST /api/advertisers/admin/campaigns/:id/refund-unspent — end it and refund what's left.
admin.post(
  "/campaigns/:id/refund-unspent",
  asyncHandler(async (req, res) => {
    const r = await query("UPDATE ad_campaigns SET is_active = FALSE WHERE id = $1 AND self_serve RETURNING id", [req.params.id]);
    if (!r.rowCount) throw notFound("Campaign not found");
    const refunded = await refundUnspent(req.params.id, false);
    ok(res, { refundedCents: refunded });
  })
);

router.use("/admin", admin);

export default router;
