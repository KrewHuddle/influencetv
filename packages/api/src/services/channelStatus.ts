import { query } from "../config/database";
import { redisClient } from "../config/redis";
import { env } from "../config/env";
import { stripe, stripeEnabled } from "../config/stripe";
import {
  channelPaymentFailedEmail,
  channelRestoredEmail,
  channelSuspendedEmail,
  sendEmail,
} from "../config/email";
import { logger } from "../config/logger";
import { enforcePlanLimits } from "./planLimits";

export type SuspensionReason = "non_payment" | "content" | "terms" | "other";
export type NonPaymentAction = "downgrade" | "suspend";

/** Days a paid plan can go unpaid before the non-payment rule applies. */
export const PAYMENT_GRACE_DAYS = 7;

/**
 * SQL condition for a channel viewers may see: approved and not suspended.
 * `a` is the table alias used in the query.
 */
export const publicChannel = (a = "c") => `(${a}.suspended_at IS NULL AND ${a}.review_status = 'approved')`;

/** SQL condition for a video whose channel (if it has one) is public. */
export const videoChannelPublic = (channelIdExpr: string) =>
  `NOT EXISTS (SELECT 1 FROM channels xc WHERE xc.id = ${channelIdExpr} AND NOT ${publicChannel("xc")})`;

const studioUrl = (channelId: string, tab?: string) =>
  `${env.FRONTEND_URL}/studio/channels/${channelId}${tab ? `?tab=${tab}` : ""}`;

/** Emails of a channel's owners and managers. */
export async function channelTeamEmails(channelId: string): Promise<string[]> {
  const { rows } = await query<{ email: string }>(
    `SELECT u.email FROM channel_members m JOIN users u ON u.id = m.user_id
      WHERE m.channel_id = $1 AND u.email IS NOT NULL`,
    [channelId]
  );
  return rows.map((r) => r.email);
}

async function mailTeam(channelId: string, m: { subject: string; html: string; text: string }) {
  for (const email of await channelTeamEmails(channelId)) {
    await sendEmail(email, m.subject, m.html, m.text);
  }
}

export async function getNonPaymentAction(): Promise<NonPaymentAction> {
  const { rows } = await query<{ value: string }>(
    "SELECT value FROM network_settings WHERE key = 'non_payment_action'"
  );
  return rows[0]?.value === "suspend" ? "suspend" : "downgrade";
}

/** Start or stop a live channel's 24-hour stream on the streaming server. */
export async function setPlayout(channelId: string, action: "start" | "stop"): Promise<void> {
  const { rows } = await query<{ slug: string; mode: string }>("SELECT slug, mode FROM channels WHERE id = $1", [channelId]);
  if (rows[0]?.mode !== "live") return;
  await redisClient
    .publish("apex:playout:control", JSON.stringify({ action, channelId, slug: rows[0].slug }))
    .catch(() => undefined);
}

/** Take a channel off the air. Returns false if it was already suspended. */
export async function suspendChannel(
  channelId: string,
  reason: SuspensionReason,
  note: string | null,
  actorId: string | null
): Promise<boolean> {
  const { rows } = await query<{ name: string }>(
    `UPDATE channels
        SET suspended_at = NOW(), suspension_reason = $2, suspension_note = $3, suspended_by = $4,
            updated_at = NOW()
      WHERE id = $1 AND suspended_at IS NULL
      RETURNING name`,
    [channelId, reason, note, actorId]
  );
  if (!rows[0]) return false;
  await setPlayout(channelId, "stop");
  // Its ads stop airing too: the ad picker skips campaigns of suspended channels.
  await mailTeam(channelId, channelSuspendedEmail(rows[0].name, reason, note, studioUrl(channelId)));
  return true;
}

/** Put a suspended channel back on the air. Returns false if it wasn't suspended. */
export async function unsuspendChannel(channelId: string): Promise<boolean> {
  const { rows } = await query<{ name: string }>(
    `UPDATE channels
        SET suspended_at = NULL, suspension_reason = NULL, suspension_note = NULL, suspended_by = NULL,
            updated_at = NOW()
      WHERE id = $1 AND suspended_at IS NOT NULL
      RETURNING name`,
    [channelId]
  );
  if (!rows[0]) return false;
  const { rows: st } = await query<{ review_status: string }>("SELECT review_status FROM channels WHERE id = $1", [channelId]);
  if (st[0]?.review_status === "approved") await setPlayout(channelId, "start");
  await mailTeam(channelId, channelRestoredEmail(rows[0].name, studioUrl(channelId)));
  return true;
}

/** A paid plan's payment failed: start the grace period and tell the team. */
export async function markChannelPaymentFailed(channelId: string): Promise<void> {
  const { rows } = await query<{ name: string; first: boolean }>(
    `UPDATE channels SET payment_failed_at = COALESCE(payment_failed_at, NOW())
      WHERE id = $1
      RETURNING name, (payment_failed_at > NOW() - INTERVAL '1 minute') AS first`,
    [channelId]
  );
  if (!rows[0]?.first) return; // only email on the first failure
  const action = await getNonPaymentAction();
  await mailTeam(channelId, channelPaymentFailedEmail(rows[0].name, PAYMENT_GRACE_DAYS, action, studioUrl(channelId, "plan")));
}

/** The plan was paid: clear the grace period and lift a non-payment suspension. */
export async function markChannelPaid(channelId: string): Promise<void> {
  await query("UPDATE channels SET payment_failed_at = NULL WHERE id = $1", [channelId]);
  const { rows } = await query<{ suspension_reason: string | null }>(
    "SELECT suspension_reason FROM channels WHERE id = $1",
    [channelId]
  );
  if (rows[0]?.suspension_reason === "non_payment") await unsuspendChannel(channelId);
}

/**
 * Hourly: paid channels still unpaid after the grace period get the network's
 * rule — move to the free plan, or be suspended. Either way the Stripe
 * subscription is cancelled so it stops retrying the card.
 */
export async function enforceNonPayment(): Promise<number> {
  const { rows } = await query<{ id: string; stripe_subscription_id: string | null }>(
    `SELECT id, stripe_subscription_id FROM channels
      WHERE payment_failed_at < NOW() - make_interval(days => $1)`,
    [PAYMENT_GRACE_DAYS]
  );
  if (!rows.length) return 0;
  const action = await getNonPaymentAction();
  for (const ch of rows) {
    try {
      if (ch.stripe_subscription_id && stripeEnabled) {
        await stripe.subscriptions.cancel(ch.stripe_subscription_id).catch((err: { code?: string }) => {
          if (err?.code !== "resource_missing") throw err;
        });
      }
      await query(
        `UPDATE channels
            SET plan = COALESCE(comp_plan, 'partner'), is_paying = comp_plan IS NOT NULL,
                plan_status = CASE WHEN comp_plan IS NOT NULL THEN 'comped' ELSE 'canceled' END,
                stripe_subscription_id = NULL, payment_failed_at = NULL
          WHERE id = $1`,
        [ch.id]
      );
      await enforcePlanLimits(ch.id);
      if (action === "suspend") await suspendChannel(ch.id, "non_payment", null, null);
    } catch (err) {
      logger.warn({ channelId: ch.id, err: (err as Error).message }, "non-payment rule failed");
    }
  }
  return rows.length;
}

/** SQL condition: the video is an advertiser's spot (it plays in ad breaks,
 *  never as a title viewers browse). `v` is the videos alias. */
export const notAdVideo = (v = "v") =>
  `NOT EXISTS (SELECT 1 FROM ad_campaigns adv_c WHERE adv_c.video_id = ${v}.id)`;
