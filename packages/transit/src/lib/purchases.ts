import * as WebBrowser from "expo-web-browser";
import { api } from "./api";

// On the web, coins and the Transit Pass are bought with Stripe Checkout.

export const purchasesAvailable = () => true;
export const buysInBrowser = true;
export class PurchaseCancelled extends Error {}

export async function setPurchaseUser(_userId: string | null): Promise<void> {}

export async function storePrices(_coinIds: string[], _passIds: string[]): Promise<Record<string, string>> {
  return {};
}

async function checkout(item: string): Promise<void> {
  const { url } = await api.post<{ url: string }>("/api/transit/me/checkout", { item });
  await WebBrowser.openBrowserAsync(url);
}

/** Web checkout takes our own ids (coins_600, pass_weekly), not store product ids. */
export const buyCoins = (packId: string) => checkout(packId);
export const buyPass = (plan: string) => checkout(`pass_${plan}`);

export async function restorePurchases(): Promise<void> {}
