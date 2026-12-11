import type Stripe from "stripe";
import { coinPackById, coinPackByStoreId, passPlanByStoreId, type TransitPassPlan } from "../config/pricing";
import { logger } from "../config/logger";
import { stripe } from "../config/stripe";
import { creditCoins, endPass, upsertPass, userExists } from "./transit";

// Money in for Transit TV: Stripe on the web, Apple and Google in the apps
// (reported by RevenueCat). Every handler is safe to run twice.

const LIVE_STRIPE = new Set(["active", "trialing", "past_due"]);

/** A Stripe Checkout for coins or a pass finished. Returns true if it was ours. */
export async function handleTransitCheckout(session: Stripe.Checkout.Session): Promise<boolean> {
  const kind = session.metadata?.kind;
  if (kind === "transit_coins") {
    if (session.payment_status !== "paid") return true;
    const pack = coinPackById(session.metadata?.pack ?? "");
    const userId = session.metadata?.userId;
    if (!pack || !userId) return true;
    await creditCoins({
      userId,
      delta: pack.coins + pack.bonus,
      reason: "purchase",
      source: "stripe",
      amountCents: session.amount_total ?? pack.cents,
      ref: `stripe:${session.id}`,
      note: `${pack.coins + pack.bonus} coins`,
    });
    return true;
  }
  if (kind === "transit_pass" && session.subscription) {
    const sub = await stripe.subscriptions.retrieve(session.subscription as string);
    await syncStripePass(sub);
    return true;
  }
  return false;
}

/** Reflect a Stripe Transit Pass subscription. */
export async function syncStripePass(sub: Stripe.Subscription, deleted = false): Promise<void> {
  const userId = sub.metadata.userId;
  const plan = sub.metadata.plan as TransitPassPlan | undefined;
  if (!userId || (plan !== "weekly" && plan !== "monthly" && plan !== "yearly")) return;
  if (deleted || !LIVE_STRIPE.has(sub.status)) {
    await endPass("stripe", sub.id, deleted ? "canceled" : sub.status);
    return;
  }
  await upsertPass({
    userId,
    plan,
    source: "stripe",
    externalId: sub.id,
    status: sub.status,
    periodEnd: new Date(sub.current_period_end * 1000),
    cancelAtPeriodEnd: sub.cancel_at_period_end,
  });
}

// ── RevenueCat (App Store and Google Play) ──────────────────────────────────

export interface RevenueCatEvent {
  id?: string;
  type: string;
  app_user_id?: string;
  original_app_user_id?: string;
  product_id?: string;
  transaction_id?: string;
  original_transaction_id?: string;
  expiration_at_ms?: number | null;
  store?: string;
  environment?: string;
  price?: number | null;
  cancel_reason?: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function storeOf(e: RevenueCatEvent): "apple" | "google" | null {
  if (e.store === "APP_STORE" || e.store === "MAC_APP_STORE") return "apple";
  if (e.store === "PLAY_STORE") return "google";
  return null;
}

/** Handle one RevenueCat webhook event. Returns what it did, for the log. */
export async function handleRevenueCatEvent(e: RevenueCatEvent): Promise<string> {
  if (e.type === "TEST") return "test";
  const source = storeOf(e);
  const userId = e.app_user_id && UUID.test(e.app_user_id) ? e.app_user_id : e.original_app_user_id;
  if (!source) return `skipped: store ${e.store}`;
  if (!userId || !UUID.test(userId) || !(await userExists(userId))) return "skipped: not a signed-in viewer";
  const productId = e.product_id ?? "";

  // Coins (a consumable): credit once per store transaction.
  const pack = coinPackByStoreId(productId);
  if (pack) {
    if (!e.transaction_id) return "skipped: no transaction";
    if (e.type === "NON_RENEWING_PURCHASE" || e.type === "INITIAL_PURCHASE") {
      const given = await creditCoins({
        userId,
        delta: pack.coins + pack.bonus,
        reason: "purchase",
        source,
        amountCents: e.price != null ? Math.round(e.price * 100) : pack.cents,
        ref: `rc:${e.transaction_id}`,
        note: `${pack.coins + pack.bonus} coins${e.environment === "SANDBOX" ? " (sandbox)" : ""}`,
      });
      return given ? `credited ${pack.coins + pack.bonus} coins` : "already credited";
    }
    if (e.type === "CANCELLATION" && e.cancel_reason === "CUSTOMER_SUPPORT") {
      await creditCoins({
        userId,
        delta: -(pack.coins + pack.bonus),
        reason: "refund",
        source,
        ref: `rc-refund:${e.transaction_id}`,
        note: "Store refund",
      });
      return "refunded coins";
    }
    return `ignored ${e.type} for coins`;
  }

  // Transit Pass: one row per original purchase, renewed in place.
  const plan = passPlanByStoreId(productId);
  if (!plan) return `skipped: unknown product ${productId}`;
  const externalId = e.original_transaction_id ?? e.transaction_id;
  if (!externalId) return "skipped: no transaction";
  const periodEnd = e.expiration_at_ms ? new Date(e.expiration_at_ms) : null;
  switch (e.type) {
    case "INITIAL_PURCHASE":
    case "RENEWAL":
    case "UNCANCELLATION":
    case "PRODUCT_CHANGE":
    case "SUBSCRIPTION_EXTENDED":
      if (!periodEnd) return "skipped: no expiry";
      await upsertPass({ userId, plan, source, externalId, status: "active", periodEnd, cancelAtPeriodEnd: false });
      return `pass ${plan} active`;
    case "CANCELLATION":
      if (e.cancel_reason === "CUSTOMER_SUPPORT") {
        await endPass(source, externalId, "refunded", true);
        return "pass refunded";
      }
      // Turned off auto-renew: it keeps working to the end of the period.
      if (periodEnd) await upsertPass({ userId, plan, source, externalId, status: "active", periodEnd, cancelAtPeriodEnd: true });
      return "pass set to end";
    case "BILLING_ISSUE":
      if (periodEnd) await upsertPass({ userId, plan, source, externalId, status: "billing_issue", periodEnd });
      return "pass billing issue";
    case "EXPIRATION":
      await endPass(source, externalId, "expired");
      return "pass expired";
    default:
      logger.info({ type: e.type }, "transit: unhandled RevenueCat event");
      return `ignored ${e.type}`;
  }
}
