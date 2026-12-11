import { Platform } from "react-native";
import Purchases, { PRODUCT_CATEGORY, type PurchasesStoreProduct } from "react-native-purchases";
import { REVENUECAT_KEYS } from "./config";

// In the phone apps, coins and the Transit Pass are bought through Apple and
// Google (their rules for digital goods). RevenueCat reports each purchase to
// our server, which credits the coins or turns the pass on.

const key = Platform.OS === "ios" ? REVENUECAT_KEYS.ios : REVENUECAT_KEYS.android;
let configured = false;

export const purchasesAvailable = () => !!key;
export const buysInBrowser = false;

/** Tie purchases to the signed-in viewer, so the server knows whose coins they are. */
export async function setPurchaseUser(userId: string | null): Promise<void> {
  if (!key) return;
  if (!configured) {
    if (!userId) return;
    Purchases.configure({ apiKey: key, appUserID: userId });
    configured = true;
    return;
  }
  if (userId) await Purchases.logIn(userId);
  else await Purchases.logOut().catch(() => undefined);
}

export interface StorePrice {
  id: string;
  price: string;
}

/** Local store prices (in the viewer's currency) for the given product ids. */
export async function storePrices(coinIds: string[], passIds: string[]): Promise<Record<string, string>> {
  if (!configured) return {};
  const [coins, subs] = await Promise.all([
    Purchases.getProducts(coinIds, PRODUCT_CATEGORY.NON_SUBSCRIPTION).catch(() => [] as PurchasesStoreProduct[]),
    Purchases.getProducts(passIds, PRODUCT_CATEGORY.SUBSCRIPTION).catch(() => [] as PurchasesStoreProduct[]),
  ]);
  return Object.fromEntries([...coins, ...subs].map((p) => [p.identifier.split(":")[0], p.priceString]));
}

export class PurchaseCancelled extends Error {}

async function buy(productId: string, category: PRODUCT_CATEGORY): Promise<void> {
  if (!configured) throw new Error("Sign in to buy.");
  const [product] = await Purchases.getProducts([productId], category);
  if (!product) throw new Error("That item isn't available in the store right now.");
  try {
    await Purchases.purchaseStoreProduct(product);
  } catch (e) {
    if ((e as { userCancelled?: boolean }).userCancelled) throw new PurchaseCancelled();
    throw e;
  }
}

export const buyCoins = (storeProductId: string) => buy(storeProductId, PRODUCT_CATEGORY.NON_SUBSCRIPTION);
export const buyPass = (storeProductId: string) => buy(storeProductId, PRODUCT_CATEGORY.SUBSCRIPTION);

/** Bring back a Transit Pass bought on this Apple / Google account. */
export async function restorePurchases(): Promise<void> {
  if (!configured) throw new Error("Sign in first.");
  await Purchases.restorePurchases();
}
