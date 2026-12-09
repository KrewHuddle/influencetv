import type Stripe from "stripe";
import { query } from "../config/database";
import { env } from "../config/env";
import { sendEmail, whitelabelAppStatusEmail } from "../config/email";
import { channelTeamEmails, publicChannel } from "./channelStatus";

// White-label: Embed (a channel's player on its own website) and Branded apps.

export const EMBED_LIVE = new Set(["active", "trialing", "past_due"]);
export const APP_PLATFORMS = ["fire_tv", "roku", "ios", "android"] as const;
export type AppPlatform = (typeof APP_PLATFORMS)[number];
export const APP_STATUSES = ["awaiting_payment", "paid", "building", "in_review", "live", "canceled"] as const;
export type AppStatus = (typeof APP_STATUSES)[number];

/** A web address someone typed, as a bare host name ('www.' and paths dropped). */
export function normalizeDomain(raw: string): string | null {
  let s = raw.trim().toLowerCase();
  if (!s) return null;
  if (!/^[a-z]+:\/\//.test(s)) s = `https://${s}`;
  let host: string;
  try {
    host = new URL(s).hostname;
  } catch {
    return null;
  }
  host = host.replace(/^www\./, "").replace(/\.$/, "");
  // A real public host name: labels of letters, digits and dashes, with a dot.
  if (!/^(?=.{3,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host)) return null;
  return host;
}

/** Reflect the Embed subscription on the channel. */
export async function syncEmbed(sub: Stripe.Subscription, deleted = false): Promise<void> {
  const channelId = sub.metadata.channelId;
  if (!channelId) return;
  await query(
    `INSERT INTO channel_embeds (channel_id, status, stripe_subscription_id)
     VALUES ($1, $2, $3)
     ON CONFLICT (channel_id) DO UPDATE
       SET status = EXCLUDED.status, stripe_subscription_id = EXCLUDED.stripe_subscription_id, updated_at = NOW()
     WHERE channel_embeds.stripe_subscription_id IS NULL OR channel_embeds.stripe_subscription_id = EXCLUDED.stripe_subscription_id
        OR EXCLUDED.status IN ('active', 'trialing')`,
    [channelId, deleted ? "canceled" : sub.status, sub.id]
  );
}

/** Reflect a Branded apps subscription on its order; the first payment marks it paid. */
export async function syncBrandedApps(sub: Stripe.Subscription, deleted = false): Promise<void> {
  const orderId = sub.metadata.orderId;
  if (!orderId) return;
  const status = deleted ? "canceled" : sub.status;
  await query(
    `UPDATE branded_app_orders
        SET subscription_status = $2::varchar, stripe_subscription_id = $3, updated_at = NOW(),
            status = CASE
              WHEN $4::boolean THEN 'canceled'
              WHEN status = 'awaiting_payment' AND $2::varchar IN ('active', 'trialing') THEN 'paid'
              ELSE status END,
            paid_at = CASE WHEN paid_at IS NULL AND $2::varchar IN ('active', 'trialing') THEN NOW() ELSE paid_at END
      WHERE id = $1`,
    [orderId, status, sub.id, deleted]
  );
}

/** Tell the channel's team where their apps stand. */
export async function notifyAppStatus(orderId: string): Promise<void> {
  const { rows } = await query<{ channel_id: string; app_name: string; status: AppStatus; status_note: string | null }>(
    "SELECT channel_id, app_name, status, status_note FROM branded_app_orders WHERE id = $1",
    [orderId]
  );
  const o = rows[0];
  if (!o) return;
  const m = whitelabelAppStatusEmail(o.app_name, o.status, o.status_note, `${env.FRONTEND_URL}/studio/channels/${o.channel_id}?tab=whitelabel`);
  for (const email of await channelTeamEmails(o.channel_id)) await sendEmail(email, m.subject, m.html, m.text);
}

/** The embed for a channel, when it is paid for and the channel is public. */
export async function liveEmbed(slug: string) {
  const { rows } = await query<{
    id: string; name: string; slug: string; mode: string; description: string | null; artwork_url: string | null;
    banner_url: string | null; hls_output_url: string | null; allowed_domains: string[]; status: string | null;
  }>(
    `SELECT c.id, c.name, c.slug, c.mode, c.description, c.artwork_url, c.banner_url, c.hls_output_url,
            e.allowed_domains, e.status
       FROM channels c JOIN channel_embeds e ON e.channel_id = c.id
      WHERE c.slug = $1 AND ${publicChannel("c")}`,
    [slug]
  );
  const e = rows[0];
  if (!e || !e.status || !EMBED_LIVE.has(e.status)) return null;
  return e;
}
