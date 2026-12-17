import { stripe } from "../config/stripe";
import { CATALOG } from "../config/pricing";

// Prices are found in Stripe by lookup key and created the first time they
// are needed, so the rate card in config/pricing.ts is the only place to edit.
const cache = new Map<string, string>();
let pending: Promise<void> | null = null;

async function loadAll(): Promise<void> {
  const keys = CATALOG.map((c) => c.lookupKey);
  // Stripe takes at most 10 lookup keys per request.
  for (let i = 0; i < keys.length; i += 10) {
    const found = await stripe.prices.list({ lookup_keys: keys.slice(i, i + 10), active: true, limit: 100 });
    for (const p of found.data) if (p.lookup_key) cache.set(p.lookup_key, p.id);
  }

  for (const item of CATALOG) {
    if (cache.has(item.lookupKey)) continue;
    const product = await stripe.products.create({
      name: item.product,
      metadata: { lookupKey: item.lookupKey },
    });
    const price = await stripe.prices.create({
      product: product.id,
      currency: "usd",
      unit_amount: item.cents,
      lookup_key: item.lookupKey,
      ...(item.interval || item.monthly ? { recurring: { interval: item.interval ?? ("month" as const) } } : {}),
    });
    cache.set(item.lookupKey, price.id);
  }
}

/** The Stripe price id for a rate-card item, creating it in Stripe if needed. */
export async function priceIdFor(lookupKey: string): Promise<string> {
  const hit = cache.get(lookupKey);
  if (hit) return hit;
  pending ??= loadAll().finally(() => {
    pending = null;
  });
  await pending;
  const id = cache.get(lookupKey);
  if (!id) throw new Error(`No Stripe price for ${lookupKey}`);
  return id;
}
