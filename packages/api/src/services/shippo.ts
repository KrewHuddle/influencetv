import { env } from "../config/env";

/**
 * Prepaid shipping labels through Shippo (https://docs.goshippo.com).
 * The network buys the label; its cost comes out of the seller's held payout.
 */
const BASE = "https://api.goshippo.com";
export const shippoEnabled = Boolean(env.SHIPPO_API_KEY);

export interface Address {
  name?: string;
  line1?: string;
  line2?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  zip?: string;
  country?: string;
  phone?: string;
}
export interface Parcel {
  weightOz: number;
  lengthIn: number;
  widthIn: number;
  heightIn: number;
}
export interface LabelRate {
  rateId: string;
  carrier: string;
  service: string;
  amountCents: number;
  days: number | null;
}

async function shippo<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (!env.SHIPPO_API_KEY) throw new Error("SHIPPO_NOT_CONFIGURED");
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { Authorization: `ShippoToken ${env.SHIPPO_API_KEY}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(30_000),
  });
  const body = (await res.json().catch(() => ({}))) as T & { detail?: string };
  if (!res.ok) throw new Error(`Shippo ${res.status}: ${(body as { detail?: string }).detail ?? JSON.stringify(body).slice(0, 300)}`);
  return body;
}

const toShippo = (a: Address) => ({
  name: a.name ?? "",
  street1: a.line1 ?? "",
  street2: a.line2 ?? "",
  city: a.city ?? "",
  state: a.state ?? "",
  zip: a.postalCode ?? a.zip ?? "",
  country: a.country ?? "US",
  phone: a.phone ?? "",
});

/** Shipping options for one box, cheapest first. */
export async function labelRates(from: Address, to: Address, p: Parcel): Promise<LabelRate[]> {
  const s = await shippo<{ rates?: Array<{ object_id: string; provider: string; servicelevel?: { name?: string }; amount: string; currency: string; estimated_days?: number | null }>; messages?: Array<{ text?: string }> }>(
    "/shipments/",
    {
      method: "POST",
      body: JSON.stringify({
        address_from: toShippo(from),
        address_to: toShippo(to),
        parcels: [
          {
            length: String(p.lengthIn),
            width: String(p.widthIn),
            height: String(p.heightIn),
            distance_unit: "in",
            weight: String(p.weightOz),
            mass_unit: "oz",
          },
        ],
        async: false,
      }),
    }
  );
  return (s.rates ?? [])
    .filter((r) => r.currency === "USD")
    .map((r) => ({
      rateId: r.object_id,
      carrier: r.provider,
      service: r.servicelevel?.name ?? "",
      amountCents: Math.round(Number(r.amount) * 100),
      days: r.estimated_days ?? null,
    }))
    .sort((a, b) => a.amountCents - b.amountCents)
    .slice(0, 6);
}

export interface Label {
  transactionId: string;
  trackingNumber: string;
  labelUrl: string;
  carrier: string;
  costCents: number;
}

/** Buy the label for a rate. */
export async function buyLabel(rateId: string): Promise<Label> {
  const t = await shippo<{
    object_id: string;
    status: string;
    tracking_number?: string;
    label_url?: string;
    messages?: Array<{ text?: string }>;
    rate?: { provider?: string; amount?: string } | string;
  }>("/transactions/", { method: "POST", body: JSON.stringify({ rate: rateId, label_file_type: "PDF_4x6", async: false }) });
  if (t.status !== "SUCCESS" || !t.tracking_number || !t.label_url) {
    throw new Error(t.messages?.map((m) => m.text).filter(Boolean).join("; ") || "The label couldn't be created");
  }
  const rate = await shippo<{ provider: string; amount: string }>(`/rates/${rateId}`);
  return {
    transactionId: t.object_id,
    trackingNumber: t.tracking_number,
    labelUrl: t.label_url,
    carrier: rate.provider,
    costCents: Math.round(Number(rate.amount) * 100),
  };
}

/** Where a package is: DELIVERED, TRANSIT, PRE_TRANSIT, RETURNED, FAILURE or UNKNOWN. */
export async function trackingStatus(carrier: string, trackingNumber: string): Promise<string> {
  const t = await shippo<{ tracking_status?: { status?: string } }>(
    `/tracks/${encodeURIComponent(carrier.toLowerCase())}/${encodeURIComponent(trackingNumber)}`
  );
  return t.tracking_status?.status ?? "UNKNOWN";
}
