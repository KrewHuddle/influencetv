import { Router, type Router as ExpressRouter } from "express";
import { z } from "zod";
import { query } from "../config/database";
import { stripe, stripeEnabled, PLATFORM_FEE } from "../config/stripe";
import { authenticate, optionalAuth } from "../middleware/auth";
import { requireChannelAccess, type ChannelScopedRequest } from "../middleware/channelAccess";
import { validateBody } from "../utils/validate";
import { asyncHandler } from "../utils/asyncHandler";
import { ok } from "../utils/response";
import { badRequest, notFound } from "../middleware/errorHandler";
import type { AuthedRequest } from "../types";

/**
 * Giving: viewers give to a church or ministry channel (website, phone, or by
 * scanning the code on the TV). The gift goes to the channel's Stripe payout
 * account; the network keeps PLATFORM_FEE.giving.
 */
const router: ExpressRouter = Router();
const UUID = /^[0-9a-f-]{36}$/i;
const MIN_CENTS = 100;
const MAX_CENTS = 1_000_000;

interface GivingChannel {
  id: string; name: string; slug: string; thumbnail_url: string | null;
  giving_enabled: boolean; giving_message: string | null; stripe_account_id: string | null;
}

async function channelBySlug(slug: string): Promise<GivingChannel> {
  const { rows } = await query<GivingChannel>(
    `SELECT id, name, slug, artwork_url AS thumbnail_url, giving_enabled, giving_message, stripe_account_id
       FROM channels WHERE slug = $1 AND suspended_at IS NULL`,
    [slug]
  );
  if (!rows[0]) throw notFound("Channel not found");
  return rows[0];
}

/** Can the channel's payout account take gifts right now? */
async function payoutsReady(accountId: string | null): Promise<boolean> {
  if (!accountId || !stripeEnabled) return false;
  try {
    const a = await stripe.accounts.retrieve(accountId);
    return a.capabilities?.transfers === "active";
  } catch {
    return false;
  }
}

// GET /api/giving/:slug — what the Give page needs.
router.get(
  "/:slug",
  asyncHandler(async (req, res) => {
    const ch = await channelBySlug(req.params.slug);
    const ready = ch.giving_enabled && (await payoutsReady(ch.stripe_account_id));
    ok(res, {
      channel: { id: ch.id, name: ch.name, slug: ch.slug, thumbnailUrl: ch.thumbnail_url },
      enabled: ch.giving_enabled,
      ready,
      message: ch.giving_message,
      feePercent: Math.round(PLATFORM_FEE.giving * 100),
    });
  })
);

const intentBody = z.object({
  amountCents: z.number().int().min(MIN_CENTS).max(MAX_CENTS),
  name: z.string().trim().max(120).optional(),
  email: z.string().trim().email().max(255).optional(),
  note: z.string().trim().max(500).optional(),
  videoId: z.string().regex(UUID).optional(),
  source: z.enum(["web", "tv", "firetv", "googletv", "roku", "mobile"]).optional(),
});

// POST /api/giving/:slug/intent — start a gift; the page confirms it with Stripe.
router.post(
  "/:slug/intent",
  optionalAuth,
  validateBody(intentBody),
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!stripeEnabled) throw badRequest("Giving is not available yet", "STRIPE_OFF");
    const b = req.body as z.infer<typeof intentBody>;
    const ch = await channelBySlug(req.params.slug);
    if (!ch.giving_enabled || !(await payoutsReady(ch.stripe_account_id))) {
      throw badRequest("This channel isn't taking gifts yet", "GIVING_OFF");
    }
    let email = b.email ?? null;
    if (!email && req.user) {
      const u = await query<{ email: string }>("SELECT email FROM users WHERE id = $1", [req.user.id]);
      email = u.rows[0]?.email ?? null;
    }
    if (!email) throw badRequest("Enter your email for the receipt", "EMAIL_REQUIRED");
    const fee = Math.round(b.amountCents * PLATFORM_FEE.giving);
    const d = await query<{ id: string }>(
      `INSERT INTO donations (channel_id, donor_user_id, donor_name, donor_email, note, amount_cents, fee_cents, source, video_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,(SELECT id FROM videos WHERE id = $9))
       RETURNING id`,
      [ch.id, req.user?.id ?? null, b.name ?? null, email, b.note ?? null, b.amountCents, fee, b.source ?? "web", b.videoId ?? null]
    );
    const donationId = d.rows[0].id;
    const pi = await stripe.paymentIntents.create(
      {
        amount: b.amountCents,
        currency: "usd",
        automatic_payment_methods: { enabled: true },
        application_fee_amount: fee,
        transfer_data: { destination: ch.stripe_account_id! },
        receipt_email: email,
        description: `Gift to ${ch.name}`,
        statement_descriptor_suffix: ch.name.replace(/[^A-Za-z0-9 ]/g, "").slice(0, 22) || undefined,
        metadata: { donationId, channelId: ch.id, kind: "giving" },
      },
      { idempotencyKey: `gift-${donationId}` }
    );
    await query("UPDATE donations SET stripe_payment_intent_id = $2 WHERE id = $1", [donationId, pi.id]);
    ok(res, { clientSecret: pi.client_secret, donationId });
  })
);

// ─────────── channel team ───────────
const teamAccess = requireChannelAccess();
const ownerOnly = requireChannelAccess({ ownerOnly: true });

// GET /api/giving/channels/:channelId/summary — settings, totals and recent gifts.
router.get(
  "/channels/:channelId/summary",
  authenticate,
  teamAccess,
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    const channelId = req.params.channelId;
    const ch = await query<{ slug: string; giving_enabled: boolean; giving_message: string | null; stripe_account_id: string | null }>(
      "SELECT slug, giving_enabled, giving_message, stripe_account_id FROM channels WHERE id = $1",
      [channelId]
    );
    const totals = await query<{ gifts: number; gross: number; fees: number; refunded: number; givers: number; month: number }>(
      `SELECT COUNT(*)::int AS gifts,
              COALESCE(SUM(amount_cents),0)::int AS gross,
              COALESCE(SUM(fee_cents),0)::int AS fees,
              COALESCE(SUM(refunded_cents),0)::int AS refunded,
              COUNT(DISTINCT COALESCE(donor_email, donor_user_id::text))::int AS givers,
              COALESCE(SUM(amount_cents) FILTER (WHERE created_at > date_trunc('month', NOW())),0)::int AS month
         FROM donations WHERE channel_id = $1 AND status IN ('succeeded','refunded')`,
      [channelId]
    );
    const recent = await query(
      `SELECT id, donor_name, donor_email, note, amount_cents, fee_cents, refunded_cents, status, source, created_at
         FROM donations WHERE channel_id = $1 AND status <> 'pending'
         ORDER BY created_at DESC LIMIT 100`,
      [channelId]
    );
    ok(res, {
      slug: ch.rows[0]?.slug,
      enabled: ch.rows[0]?.giving_enabled ?? false,
      message: ch.rows[0]?.giving_message ?? null,
      payoutsReady: await payoutsReady(ch.rows[0]?.stripe_account_id ?? null),
      feePercent: Math.round(PLATFORM_FEE.giving * 100),
      totals: totals.rows[0],
      recent: recent.rows,
    });
  })
);

const settingsBody = z.object({
  enabled: z.boolean().optional(),
  message: z.string().trim().max(500).nullable().optional(),
});

// PATCH /api/giving/channels/:channelId — turn giving on or off, set the ask.
router.patch(
  "/channels/:channelId",
  authenticate,
  ownerOnly,
  validateBody(settingsBody),
  asyncHandler(async (req: ChannelScopedRequest, res) => {
    const b = req.body as z.infer<typeof settingsBody>;
    await query(
      `UPDATE channels SET
         giving_enabled = COALESCE($2, giving_enabled),
         giving_message = CASE WHEN $3::boolean THEN $4 ELSE giving_message END
       WHERE id = $1`,
      [req.params.channelId, b.enabled ?? null, b.message !== undefined, b.message ?? null]
    );
    ok(res, { saved: true });
  })
);

export default router;
