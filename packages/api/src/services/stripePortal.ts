import type Stripe from "stripe";
import { stripe } from "../config/stripe";
import { env } from "../config/env";
import { priceIdFor } from "./stripeCatalog";

// Stripe's customer billing page needs a saved configuration in live mode.
// We create the two we use on first need and remember them.
const configs = new Map<string, string>();

async function findOrCreate(key: string, build: () => Promise<Stripe.BillingPortal.ConfigurationCreateParams>) {
  const hit = configs.get(key);
  if (hit) return hit;
  const list = await stripe.billingPortal.configurations.list({ active: true, limit: 100 });
  const existing = list.data.find((c) => c.metadata?.itvPortal === key);
  if (existing) {
    configs.set(key, existing.id);
    return existing.id;
  }
  const params = await build();
  const created = await stripe.billingPortal.configurations.create({
    ...params,
    metadata: { itvPortal: key },
  });
  configs.set(key, created.id);
  return created.id;
}

const base = {
  business_profile: {
    privacy_policy_url: `${env.FRONTEND_URL}/privacy`,
    terms_of_service_url: `${env.FRONTEND_URL}/terms`,
  },
};

/** Viewers and advertisers: update card, see invoices, cancel. */
export const generalPortalConfig = () =>
  findOrCreate("general", async () => ({
    ...base,
    features: {
      invoice_history: { enabled: true },
      payment_method_update: { enabled: true },
      subscription_cancel: { enabled: true, mode: "at_period_end" },
    },
  }));

/** Channels: the same, plus switching between Channel Pro and Channel Plus. */
export const channelPortalConfig = () =>
  findOrCreate("channel_plans", async () => {
    const [pro, plus] = await Promise.all([priceIdFor("channel_pro_monthly"), priceIdFor("channel_plus_monthly")]);
    const [proPrice, plusPrice] = await Promise.all([stripe.prices.retrieve(pro), stripe.prices.retrieve(plus)]);
    return {
      ...base,
      features: {
        invoice_history: { enabled: true },
        payment_method_update: { enabled: true },
        subscription_cancel: { enabled: true, mode: "at_period_end" as const },
        subscription_update: {
          enabled: true,
          default_allowed_updates: ["price" as const],
          proration_behavior: "create_prorations" as const,
          products: [
            { product: proPrice.product as string, prices: [pro] },
            { product: plusPrice.product as string, prices: [plus] },
          ],
        },
      },
    };
  });
