"use client";
import { useState } from "react";
import useSWR from "swr";
import { api, swrFetcher } from "@/lib/api";
import { useToast } from "@/components/ui/Toast";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { LabelBuyer } from "@/components/shop/LabelBuyer";
import { ShippingAddressCard } from "@/components/account/ShippingAddressCard";

interface Order {
  id: string;
  order_number: string;
  status: string;
  subtotal_cents: number;
  refunded_cents: number;
  tracking_number: string | null;
  shipping_carrier: string | null;
  shipping_address: { name?: string; line1?: string; line2?: string; city?: string; state?: string; zip?: string; postalCode?: string } | null;
  shipping_cents?: number;
  buyer_name: string | null;
  items_summary: string | null;
  created_at: string;
  shipment_group?: string | null;
  shipped_at?: string | null;
  payout_status?: string | null;
  payout_cents?: number | null;
  label_url?: string | null;
  label_cost_cents?: number;
  tracking_status?: string | null;
}

/** When the seller gets the money for an order (paid after delivery). */
function payoutLine(o: Order): string | null {
  if (o.payout_status === "released") return `Paid to you: ${money(o.payout_cents ?? 0)}`;
  if (o.payout_status === "none") return null;
  if (o.payout_status !== "held") return null;
  if (o.shipped_at) {
    const by = new Date(new Date(o.shipped_at).getTime() + 7 * 86400000);
    return `Paid to you when delivered (by ${by.toLocaleDateString()} at the latest)`;
  }
  return "Paid to you once it's delivered — ship it to get paid";
}

const CARRIERS = ["USPS", "UPS", "FedEx", "DHL", "Other"];
const money = (c: number) => `$${(c / 100).toFixed(2)}`;
const errMsg = (e: unknown, fallback: string) =>
  (e as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message ?? fallback;

export default function SellerOrdersPage() {
  const { toast } = useToast();
  const { data, mutate } = useSWR<{ items: Order[] }>("/api/shop/orders?limit=50", swrFetcher, {
    shouldRetryOnError: false,
  });
  const [tracking, setTracking] = useState<Record<string, string>>({});
  const [carrier, setCarrier] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [labelFor, setLabelFor] = useState<string | null>(null);
  const { data: shipFromData } = useSWR<{ labels: boolean }>("/api/shop/ship-from", swrFetcher);
  const labels = shipFromData?.labels ?? false;
  // Combined shipping: unshipped orders one buyer got in one show share a box.
  const boxes = new Map<string, Order[]>();
  for (const o of data?.items ?? []) {
    if (o.shipment_group && (o.status === "paid" || o.status === "processing")) {
      boxes.set(o.shipment_group, [...(boxes.get(o.shipment_group) ?? []), o]);
    }
  }

  const run = async (id: string, path: string, body: unknown, done: string) => {
    setBusy(id);
    try {
      await api.post(`/api/shop/orders/${id}/${path}`, body);
      toast({ title: done });
      void mutate();
    } catch (e) {
      toast({ title: "That didn't work", description: errMsg(e, "Try again."), variant: "error" });
    } finally {
      setBusy(null);
    }
  };

  const refund = (o: Order) => {
    const left = o.subtotal_cents - (o.refunded_cents ?? 0);
    const amount = window.prompt(`Refund how much? (up to ${money(left)})`, (left / 100).toFixed(2));
    if (amount == null) return;
    const cents = Math.round(Number(amount) * 100);
    if (!cents || cents <= 0 || cents > left) {
      toast({ title: "Enter an amount up to " + money(left), variant: "error" });
      return;
    }
    const reason = window.prompt("Reason (the buyer won't see this)", "") ?? "";
    void run(o.id, "refund", { amountCents: cents, reason }, `Refunded ${money(cents)}`);
  };

  return (
    <div className="px-6 py-6">
      <h1 className="mb-1 font-display text-2xl">Orders</h1>
      <p className="mb-6 text-sm text-itv-muted">
        Ship paid orders. You&apos;re paid when the package is delivered (or 7 days after you ship). Refunds go back to the buyer&apos;s card.
      </p>
      <div className="space-y-2">
        {(data?.items ?? []).map((o) => {
          const left = o.subtotal_cents - (o.refunded_cents ?? 0);
          const addr = o.shipping_address;
          const box = o.shipment_group ? boxes.get(o.shipment_group) ?? [] : [];
          const together = box.length > 1 ? box.filter((x) => x.id !== o.id) : [];
          return (
            <div key={o.id} className="rounded-lg border border-itv-border bg-itv-surface p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="text-sm font-medium">
                    {o.order_number} · {o.buyer_name ?? "Buyer"}
                  </p>
                  <p className="text-xs text-itv-muted">
                    {money(o.subtotal_cents)}
                    {o.shipping_cents ? ` + ${money(o.shipping_cents)} shipping` : ""}
                    {o.refunded_cents ? ` (refunded ${money(o.refunded_cents)})` : ""} ·{" "}
                    {new Date(o.created_at).toLocaleDateString()}
                  </p>
                  {o.items_summary && <p className="mt-1 text-xs">{o.items_summary}</p>}
                  {together.length > 0 && (
                    <p className="mt-1 text-xs font-medium text-itv-cyan">
                      📦 Ship in one box with {together.map((x) => x.order_number).join(", ")} (combined shipping)
                    </p>
                  )}
                  {addr?.line1 && (
                    <p className="mt-1 text-xs text-itv-faint">
                      Ship to: {[addr.name, addr.line1, addr.line2, addr.city, addr.state, addr.postalCode ?? addr.zip].filter(Boolean).join(", ")}
                    </p>
                  )}
                  {o.tracking_number && (
                    <p className="mt-1 text-xs text-itv-faint">
                      {o.shipping_carrier ?? "Tracking"}: {o.tracking_number}
                      {o.tracking_status ? ` · ${o.tracking_status.toLowerCase().replace("_", " ")}` : ""}
                      {o.label_url && (
                        <>
                          {" · "}
                          <a href={o.label_url} target="_blank" rel="noreferrer" className="text-itv-cyan underline">
                            Label PDF
                          </a>
                        </>
                      )}
                    </p>
                  )}
                  {payoutLine(o) && <p className="mt-1 text-xs text-itv-muted">💵 {payoutLine(o)}</p>}
                </div>
                <Badge>{o.status}</Badge>
              </div>
              {(o.status === "paid" || o.status === "processing") && (
                <div className="mt-3 flex flex-wrap gap-2">
                  <select
                    value={carrier[o.id] ?? "USPS"}
                    onChange={(e) => setCarrier({ ...carrier, [o.id]: e.target.value })}
                    className="rounded border border-itv-border bg-itv-bg px-2 py-1.5 text-sm"
                  >
                    {CARRIERS.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                  <input
                    placeholder="Tracking #"
                    value={tracking[o.id] ?? ""}
                    onChange={(e) => setTracking({ ...tracking, [o.id]: e.target.value })}
                    className="min-w-[10rem] flex-1 rounded border border-itv-border bg-itv-bg px-3 py-1.5 text-sm"
                  />
                  <Button
                    className="text-xs"
                    disabled={busy === o.id || !tracking[o.id]?.trim()}
                    onClick={() =>
                      run(o.id, "fulfill", { trackingNumber: tracking[o.id], carrier: carrier[o.id] ?? "USPS" }, "Marked shipped; buyer emailed")
                    }
                  >
                    {together.length > 0 ? `Mark box shipped (${together.length + 1} orders)` : "Mark Shipped"}
                  </Button>
                  {labels && addr?.line1 && o.payout_status === "held" && (
                    <Button className="text-xs" variant="subtle" onClick={() => setLabelFor(labelFor === o.id ? null : o.id)}>
                      {labelFor === o.id ? "Close" : "Buy a label"}
                    </Button>
                  )}
                </div>
              )}
              {labelFor === o.id && (o.status === "paid" || o.status === "processing") && (
                <LabelBuyer orderId={o.id} onDone={() => void mutate()} />
              )}
              <div className="mt-3 flex flex-wrap gap-2">
                {o.status === "shipped" && (
                  <Button className="text-xs" variant="subtle" disabled={busy === o.id} onClick={() => run(o.id, "delivered", {}, "Marked delivered")}>
                    Mark Delivered
                  </Button>
                )}
                {["paid", "processing", "shipped", "delivered"].includes(o.status) && left > 0 && (
                  <Button className="text-xs" variant="ghost" disabled={busy === o.id} onClick={() => refund(o)}>
                    Refund
                  </Button>
                )}
                {o.status === "pending" && (
                  <Button className="text-xs" variant="ghost" disabled={busy === o.id} onClick={() => run(o.id, "cancel", {}, "Order cancelled")}>
                    Cancel
                  </Button>
                )}
              </div>
            </div>
          );
        })}
        {!data?.items?.length && <p className="text-sm text-itv-muted">No orders yet.</p>}
      </div>
      {labels && (
        <ShippingAddressCard
          endpoint="/api/shop/ship-from"
          title="Ship-from address"
          blurb="The return address printed on your prepaid labels."
          anchor="ship-from"
        />
      )}
    </div>
  );
}
