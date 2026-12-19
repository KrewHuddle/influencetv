import express, { Router, type Router as ExpressRouter } from "express";
import type Stripe from "stripe";
import { applyRefundEffects } from "../services/billingHub";
import { syncBrandedApps, syncEmbed } from "../services/whitelabel";
import {
  handleBillingCheckout,
  recordSponsorshipInvoice,
  syncChannelPlan,
  syncSponsorship,
} from "../services/billingWebhooks";
import { markChannelPaid, markChannelPaymentFailed } from "../services/channelStatus";
import { stripe } from "../config/stripe";
import { env } from "../config/env";
import { query, transaction } from "../config/database";
import { redisClient } from "../config/redis";
import { clearUserCache } from "../middleware/auth";
import { sendEmail, welcomeEmail } from "../config/email";
import { estimateStripeFee, PLATFORM_FEE } from "../config/stripe";
import { referralCut } from "../services/bookFees";
import { connectionFor, forwardOrder, reconcileOrder, syncOneProduct, printify, validSignature } from "../services/printify";
import { logger } from "../config/logger";
import { completeDonation } from "../services/giving";
import { getIo, rooms } from "../sockets";
import { markAdInvoice } from "../services/adBilling";
import { handleTransitCheckout, syncStripePass } from "../services/transitBilling";

const router: ExpressRouter = Router();

async function alreadyProcessed(eventId: string): Promise<boolean> {
  // SET NX with TTL → idempotency guard (safe to receive duplicates).
  const set = await redisClient.set(`stripe:evt:${eventId}`, "1", "EX", 86400, "NX");
  return set === null;
}

async function audit(action: string, targetId: string | null, data: unknown): Promise<void> {
  await query(
    `INSERT INTO audit_log (action, target_type, target_id, new_values)
     VALUES ($1,'stripe',$2,$3)`,
    [action, targetId, JSON.stringify(data)]
  ).catch(() => undefined);
}

// ─── subscription (platform plan) helpers ───
async function upsertSubscription(sub: Stripe.Subscription, userId: string, plan: string): Promise<void> {
  await transaction(async (c) => {
    await c.query(
      `INSERT INTO subscriptions
         (user_id, plan, stripe_subscription_id, stripe_price_id, status,
          current_period_start, current_period_end, cancel_at_period_end)
       VALUES ($1,$2,$3,$4,$5,to_timestamp($6),to_timestamp($7),$8)
       ON CONFLICT (stripe_subscription_id) DO UPDATE SET
         status = EXCLUDED.status,
         current_period_end = EXCLUDED.current_period_end,
         cancel_at_period_end = EXCLUDED.cancel_at_period_end,
         plan = EXCLUDED.plan, updated_at = NOW()`,
      [
        userId, plan, sub.id, sub.items.data[0]?.price.id ?? null, sub.status,
        sub.current_period_start, sub.current_period_end, sub.cancel_at_period_end,
      ]
    );
    await c.query(
      "UPDATE users SET subscription_plan = $1::subscription_plan WHERE id = $2",
      [plan, userId]
    );
  });
  await clearUserCache(userId);
}

async function recordPatronEarning(sub: Stripe.Subscription, invoice: Stripe.Invoice): Promise<void> {
  const creatorId = sub.metadata.creatorId;
  const tierId = sub.metadata.tierId;
  const fanId = sub.metadata.fanId;
  if (!creatorId || !tierId || !fanId) return;
  const gross = invoice.amount_paid;
  const platformFee = Math.round(gross * PLATFORM_FEE.patron);
  const stripeFee = estimateStripeFee(gross);
  await transaction(async (c) => {
    await c.query(
      `INSERT INTO patron_subscriptions
         (fan_id, creator_id, tier_id, stripe_subscription_id, status, current_period_end)
       VALUES ($1,$2,$3,$4,'active',to_timestamp($5))
       ON CONFLICT (fan_id, creator_id) DO UPDATE SET
         status='active', tier_id=EXCLUDED.tier_id,
         current_period_end=EXCLUDED.current_period_end, updated_at=NOW()`,
      [fanId, creatorId, tierId, sub.id, sub.current_period_end]
    );
    await c.query(
      `INSERT INTO creator_earnings
         (creator_id, source, source_id, gross_cents, platform_fee_cents, stripe_fee_cents, net_cents)
       VALUES ($1,'patron',$2,$3,$4,$5,$6)`,
      [creatorId, sub.id, gross, platformFee, stripeFee, gross - platformFee - stripeFee]
    );
    await c.query(
      "UPDATE patron_tiers SET subscriber_count = subscriber_count + 1 WHERE id = $1",
      [tierId]
    );
  });
}

async function handleEvent(event: Stripe.Event): Promise<void> {
  switch (event.type) {
    case "checkout.session.completed": {
      const session = event.data.object as Stripe.Checkout.Session;
      // Channel plans and Advertise-page orders.
      if (await handleBillingCheckout(session)) break;
      // Transit TV coins and the Transit Pass.
      if (await handleTransitCheckout(session)) break;
      if (session.mode !== "subscription" || !session.subscription) break;
      const sub = await stripe.subscriptions.retrieve(session.subscription as string);
      // Patron checkouts carry creatorId/tierId/fanId; plan checkouts carry userId/plan.
      if (sub.metadata.creatorId) break; // handled on invoice.paid
      const userId = session.metadata?.userId;
      const plan = session.metadata?.plan ?? "premium";
      if (!userId) break;
      const first = await query(
        "SELECT 1 FROM subscriptions WHERE user_id = $1 LIMIT 1",
        [userId]
      );
      await upsertSubscription(sub, userId, plan);
      if (first.rowCount === 0) {
        const u = await query<{ email: string; display_name: string }>(
          "SELECT email, display_name FROM users WHERE id = $1",
          [userId]
        );
        if (u.rows[0]) {
          const m = welcomeEmail(u.rows[0].display_name ?? "there");
          await sendEmail(u.rows[0].email, m.subject, m.html, m.text);
        }
      }
      break;
    }

    case "invoice.paid": {
      const invoice = event.data.object as Stripe.Invoice;
      if (!invoice.subscription) {
        // An ad or sponsorship invoice we emailed to an advertiser.
        if (invoice.metadata?.adInvoice) await markAdInvoice(invoice.id, "paid");
        break;
      }
      const sub = await stripe.subscriptions.retrieve(invoice.subscription as string);
      if (sub.metadata.kind === "ad_order") {
        await recordSponsorshipInvoice(invoice, sub);
        break;
      }
      if (sub.metadata.kind === "channel_plan") {
        await syncChannelPlan(sub);
        if (sub.metadata.channelId) await markChannelPaid(sub.metadata.channelId);
        break;
      }
      if (sub.metadata.creatorId) {
        await recordPatronEarning(sub, invoice);
        break;
      }
      // A Transit Pass renewed; the invoice is still logged for the viewer below.
      if (sub.metadata.kind === "transit_pass") await syncStripePass(sub);
      const userId = sub.metadata.userId;
      if (userId) {
        await query(
          `INSERT INTO invoices
             (user_id, stripe_invoice_id, stripe_payment_intent_id, amount_total, amount_paid, status, invoice_url, paid_at)
           VALUES ($1,$2,$3,$4,$5,'paid',$6,NOW())
           ON CONFLICT (stripe_invoice_id) DO NOTHING`,
          [
            userId, invoice.id, invoice.payment_intent as string | null,
            invoice.amount_due, invoice.amount_paid, invoice.hosted_invoice_url,
          ]
        );
        await query(
          `UPDATE subscriptions SET status='active', current_period_end=to_timestamp($1)
           WHERE stripe_subscription_id=$2`,
          [sub.current_period_end, sub.id]
        );
      }
      break;
    }

    case "invoice.voided": {
      const invoice = event.data.object as Stripe.Invoice;
      if (invoice.metadata?.adInvoice) await markAdInvoice(invoice.id, "void");
      break;
    }

    case "invoice.payment_failed": {
      const invoice = event.data.object as Stripe.Invoice;
      if (!invoice.subscription) break;
      const failedSub = await stripe.subscriptions.retrieve(invoice.subscription as string);
      if (failedSub.metadata.kind === "channel_plan" && failedSub.metadata.channelId) {
        // Grace period starts; the hourly check applies the network's rule after it.
        await markChannelPaymentFailed(failedSub.metadata.channelId);
        break;
      }
      await query(
        "UPDATE subscriptions SET status='past_due' WHERE stripe_subscription_id=$1",
        [invoice.subscription as string]
      );
      // 3-day grace: do NOT revoke access here.
      break;
    }

    case "customer.subscription.updated": {
      const sub = event.data.object as Stripe.Subscription;
      if (sub.metadata.kind === "transit_pass") {
        await syncStripePass(sub);
        break;
      }
      if (sub.metadata.kind === "channel_embed") {
        await syncEmbed(sub);
        break;
      }
      if (sub.metadata.kind === "branded_apps") {
        await syncBrandedApps(sub);
        break;
      }
      if (sub.metadata.kind === "channel_plan") {
        await syncChannelPlan(sub);
        break;
      }
      if (sub.metadata.kind === "ad_order") {
        await syncSponsorship(sub, false);
        break;
      }
      const userId = sub.metadata.userId;
      const plan = sub.metadata.plan;
      if (userId && plan) await upsertSubscription(sub, userId, plan);
      break;
    }

    case "customer.subscription.deleted": {
      const sub = event.data.object as Stripe.Subscription;
      // Before the viewer-plan branch below, which would reset the viewer's plan.
      if (sub.metadata.kind === "transit_pass") {
        await syncStripePass(sub, true);
        break;
      }
      if (sub.metadata.kind === "channel_embed") {
        await syncEmbed(sub, true);
        break;
      }
      if (sub.metadata.kind === "branded_apps") {
        await syncBrandedApps(sub, true);
        break;
      }
      if (sub.metadata.kind === "channel_plan") {
        await syncChannelPlan(sub, true);
        break;
      }
      if (sub.metadata.kind === "ad_order") {
        await syncSponsorship(sub, true);
        break;
      }
      if (sub.metadata.creatorId && sub.metadata.tierId) {
        await query(
          "UPDATE patron_subscriptions SET status='cancelled', cancelled_at=NOW() WHERE stripe_subscription_id=$1",
          [sub.id]
        );
        await query(
          "UPDATE patron_tiers SET subscriber_count = GREATEST(0, subscriber_count - 1) WHERE id=$1",
          [sub.metadata.tierId]
        );
        break;
      }
      const userId = sub.metadata.userId;
      if (userId) {
        await transaction(async (c) => {
          await c.query(
            "UPDATE users SET subscription_plan='free' WHERE id=$1",
            [userId]
          );
          await c.query(
            "UPDATE subscriptions SET status='cancelled', cancelled_at=NOW() WHERE stripe_subscription_id=$1",
            [sub.id]
          );
        });
        await clearUserCache(userId);
      }
      break;
    }

    case "payment_intent.succeeded": {
      const pi = event.data.object as Stripe.PaymentIntent;
      if (pi.metadata.donationId) {
        await completeDonation(pi.metadata.donationId, pi.id);
        break;
      }
      const orderId = pi.metadata.orderId;
      if (!orderId) break;
      await transaction(async (c) => {
        const o = await c.query<{ seller_id: string; subtotal_cents: number; platform_fee_cents: number | null; source_video_id: string | null; source_channel_id: string | null }>(
          "UPDATE orders SET status='paid', updated_at=NOW() WHERE id=$1 AND status='pending' RETURNING seller_id, subtotal_cents, platform_fee_cents, source_video_id, source_channel_id",
          [orderId]
        );
        if (!o.rows[0]) return;
        // Deduct inventory per line item.
        const items = await c.query<{ product_id: string; quantity: number }>(
          "SELECT product_id, quantity FROM order_items WHERE order_id=$1",
          [orderId]
        );
        for (const it of items.rows) {
          await c.query(
            "UPDATE products SET inventory_count = GREATEST(0, inventory_count - $1), sale_count = sale_count + $1 WHERE id=$2 AND track_inventory",
            [it.quantity, it.product_id]
          );
        }
        // Nothing to ship (ebooks, audiobooks): the buyer downloads it now, and
        // the seller's payout is released by the next sweep.
        const kinds = await c.query<{ n: number; digital: number }>(
          `SELECT COUNT(*)::int AS n, COUNT(*) FILTER (WHERE p.is_digital)::int AS digital
             FROM order_items oi JOIN products p ON p.id = oi.product_id WHERE oi.order_id = $1`,
          [orderId]
        );
        if (kinds.rows[0] && kinds.rows[0].n > 0 && kinds.rows[0].n === kinds.rows[0].digital) {
          await c.query("UPDATE orders SET download_url=$2 WHERE id=$1", [orderId, `/api/orders/${orderId}/download`]);
        }
        const gross = o.rows[0].subtotal_cents ?? pi.amount;
        // The fee set at checkout (each product has its own rate).
        const platformFee = o.rows[0].platform_fee_cents ?? Math.round(gross * PLATFORM_FEE.shop);
        const stripeFee = estimateStripeFee(gross);
        await c.query(
          `INSERT INTO creator_earnings
             (creator_id, source, source_id, gross_cents, platform_fee_cents, stripe_fee_cents, net_cents)
           VALUES ($1,'shop',$2,$3,$4,$5,$6)`,
          [o.rows[0].seller_id, orderId, gross, platformFee, stripeFee, gross - platformFee - stripeFee]
        );
        // The creator whose video (or channel) sold it gets a share of the
        // network's fee. Not the seller selling on their own video.
        const referrer = await c.query<{ creator_id: string | null }>(
          `SELECT COALESCE(
             (SELECT creator_id FROM videos WHERE id = $1),
             (SELECT created_by FROM channels WHERE id = $2)
           ) AS creator_id`,
          [o.rows[0].source_video_id, o.rows[0].source_channel_id]
        );
        const creatorId = referrer.rows[0]?.creator_id;
        if (creatorId && creatorId !== o.rows[0].seller_id) {
          // Half of the network's fee on this order (6% of a 12% sale, 5% of a 10% one).
          const cut = referralCut(platformFee);
          if (cut > 0) {
            await c.query(
              `INSERT INTO creator_earnings
                 (creator_id, source, source_id, gross_cents, platform_fee_cents, stripe_fee_cents, net_cents)
               VALUES ($1,'haggle_referral',$2,$3,0,0,$4)`,
              [creatorId, orderId, gross, cut]
            );
          }
        }
      });
      const seller = await query<{ seller_id: string }>(
        "SELECT seller_id FROM orders WHERE id=$1",
        [orderId]
      );
      if (seller.rows[0]) {
        try {
          getIo().to(rooms.user(seller.rows[0].seller_id)).emit("new-order", { orderId });
        } catch { /* socket optional */ }
      }
      // Print-on-demand items go to Printify now (the sweep retries if this fails).
      void forwardOrder(orderId).catch(() => undefined);
      break;
    }

    case "payment_intent.payment_failed": {
      const pi = event.data.object as Stripe.PaymentIntent;
      if (pi.metadata.donationId) {
        await query("UPDATE donations SET status='failed' WHERE id=$1 AND status='pending'", [pi.metadata.donationId]);
      }
      const orderId = pi.metadata.orderId;
      if (orderId) {
        await query("UPDATE orders SET status='cancelled' WHERE id=$1 AND status='pending'", [orderId]);
      }
      break;
    }

    case "charge.refunded": {
      // A refund made here or in the Stripe dashboard: shrink (or take back)
      // the channels' ad shares and mark refunded orders. Safe to repeat.
      const charge = event.data.object as Stripe.Charge;
      await applyRefundEffects(charge.id);
      break;
    }

    default:
      break;
  }
}

// Raw body ONLY for this route (signature verification needs the exact bytes).
router.post(
  "/stripe",
  express.raw({ type: "application/json" }),
  async (req, res) => {
    const sig = req.headers["stripe-signature"];
    if (!sig || !env.STRIPE_WEBHOOK_SECRET) {
      res.status(400).send("missing signature");
      return;
    }
    let event: Stripe.Event;
    try {
      event = stripe.webhooks.constructEvent(
        req.body as Buffer,
        sig,
        env.STRIPE_WEBHOOK_SECRET
      );
    } catch (err) {
      res.status(400).send(`invalid: ${(err as Error).message}`);
      return;
    }

    if (await alreadyProcessed(event.id)) {
      res.json({ received: true });
      return;
    }
    try {
      await handleEvent(event);
      await audit(`stripe.${event.type}`, event.id, { type: event.type });
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error("Webhook handler failed for %s: %s", event.type, (err as Error).message);
      // Let Stripe retry — release the idempotency key.
      await redisClient.del(`stripe:evt:${event.id}`);
      res.status(500).send("handler error");
      return;
    }
    res.json({ received: true });
  }
);

// Printify: order status and tracking, and products published or changed.
// Signed with the secret we set for this seller's connection.
router.post(
  "/printify/:connectionId",
  express.raw({ type: "*/*", limit: "2mb" }),
  async (req, res) => {
    const id = req.params.connectionId;
    if (!/^[0-9a-f-]{36}$/i.test(id)) {
      res.status(404).end();
      return;
    }
    const c = await connectionFor({ id }).catch(() => null);
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from("");
    if (!c?.webhook_secret || !validSignature(raw, req.header("x-pfy-signature"), c.webhook_secret)) {
      res.status(401).send("bad signature");
      return;
    }
    let ev: { id?: string; type?: string; resource?: { id?: string; type?: string } };
    try {
      ev = JSON.parse(raw.toString("utf8"));
    } catch {
      res.status(400).end();
      return;
    }
    // Answer fast; do the work after.
    res.json({ received: true });
    const rid = String(ev.resource?.id ?? "");
    if (!rid || (ev.id && !(await redisClient.set(`printify:evt:${ev.id}`, "1", "EX", 86400, "NX").catch(() => "OK")))) return;
    try {
      if (ev.type?.startsWith("order:")) {
        await reconcileOrder(c, rid);
      } else if (ev.type === "product:publish:started" || ev.type === "product:updated") {
        const seller = await query<{ role: string }>("SELECT role FROM users WHERE id = $1", [c.seller_id]);
        const pid = await syncOneProduct(c, rid, seller.rows[0]?.role === "super_admin");
        if (ev.type === "product:publish:started") {
          // Printify waits to hear the product is live on our side.
          const path = pid ? "publishing_succeeded" : "publishing_failed";
          const body = pid
            ? { external: { id: pid, handle: `${env.FRONTEND_URL}/shop/product/${pid}` } }
            : { reason: "No enabled variants, or the product is hidden" };
          await printify(c.token, "POST", `/shops/${c.shop_id}/products/${rid}/${path}.json`, body).catch(() => undefined);
        }
      } else if (ev.type === "product:deleted") {
        await query("UPDATE products SET status = 'archived', updated_at = NOW() WHERE pod_connection_id = $1 AND pod_product_id = $2", [c.id, rid]);
      }
    } catch (err) {
      logger.warn({ err: (err as Error).message, type: ev.type }, "printify webhook handling failed");
    }
  }
);

export default router;
