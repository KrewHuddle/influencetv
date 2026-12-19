"use client";

import { useState } from "react";
import Link from "next/link";
import useSWR from "swr";
import { apiPost, swrFetcher } from "@/lib/api";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { useToast } from "@/components/ui/Toast";

interface Offer {
  id: string;
  product_id: string;
  title: string;
  base_price_cents: number;
  amount_cents: number;
  counter_cents: number | null;
  status: string;
  message: string | null;
  expires_at: string;
  created_at: string;
  buyer_name: string;
  seller_name: string;
}

const money = (c: number) => `$${(c / 100).toFixed(2)}`;
const LABEL: Record<string, string> = {
  pending: "Waiting",
  countered: "Countered",
  accepted: "Accepted",
  paid: "Sold",
  declined: "Declined",
  expired: "Expired",
  failed: "Card declined",
};
const errMsg = (e: unknown, fallback: string) =>
  (e as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message ?? fallback;

/** Offers on Buy It Now items: the ones a seller got, or the ones a buyer made. */
export function OffersList({ side }: { side: "received" | "made" }) {
  const { toast } = useToast();
  const { data, mutate } = useSWR<{ received: Offer[]; made: Offer[] }>("/api/shop/offers", swrFetcher, { refreshInterval: 30000 });
  const [counter, setCounter] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const list = data?.[side] ?? [];

  const act = async (id: string, path: string, body?: unknown, done?: string) => {
    setBusy(id);
    try {
      const r = await apiPost<{ status: string }>(`/api/shop/offers/${id}/${path}`, body);
      toast({ title: r.status === "failed" ? "The buyer's card was declined" : done ?? "Done" });
      void mutate();
    } catch (e) {
      toast({ title: "That didn't work", description: errMsg(e, "Try again."), variant: "error" });
    } finally {
      setBusy(null);
    }
  };

  return (
    <ul className="space-y-2">
      {list.map((o) => {
        const open = o.status === "pending" || o.status === "countered";
        return (
          <li key={o.id} className="rounded-lg border border-itv-border bg-itv-surface p-4 text-sm">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <Link href={`/shop/product/${o.product_id}`} className="font-medium hover:underline">
                  {o.title}
                </Link>
                <p className="text-xs text-itv-muted">
                  {side === "received" ? o.buyer_name : o.seller_name} offered{side === "made" ? " (you)" : ""} {money(o.amount_cents)} · listed{" "}
                  {money(o.base_price_cents)}
                  {o.counter_cents ? ` · counter ${money(o.counter_cents)}` : ""}
                  {open ? ` · expires ${new Date(o.expires_at).toLocaleString()}` : ""}
                </p>
                {o.message && <p className="mt-1 text-xs italic">“{o.message}”</p>}
              </div>
              <Badge>{LABEL[o.status] ?? o.status}</Badge>
            </div>
            {side === "received" && o.status === "pending" && (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Button size="sm" disabled={busy === o.id} onClick={() => void act(o.id, "accept", undefined, `Sold for ${money(o.amount_cents)}`)}>
                  Accept {money(o.amount_cents)}
                </Button>
                <span className="text-xs text-itv-muted">or counter $</span>
                <input
                  aria-label="Counter offer"
                  inputMode="decimal"
                  value={counter[o.id] ?? ""}
                  onChange={(e) => setCounter({ ...counter, [o.id]: e.target.value })}
                  className="w-24 rounded border border-itv-border bg-itv-bg px-2 py-1 text-sm"
                />
                <Button
                  size="sm"
                  variant="subtle"
                  disabled={busy === o.id || !counter[o.id]}
                  onClick={() => void act(o.id, "counter", { amountCents: Math.round(Number(counter[o.id]) * 100) }, "Counter sent")}
                >
                  Counter
                </Button>
                <Button size="sm" variant="ghost" disabled={busy === o.id} onClick={() => void act(o.id, "decline", undefined, "Declined")}>
                  Decline
                </Button>
              </div>
            )}
            {side === "made" && open && (
              <div className="mt-3 flex flex-wrap gap-2">
                {o.status === "countered" && o.counter_cents && (
                  <Button size="sm" disabled={busy === o.id} onClick={() => void act(o.id, "accept-counter", undefined, `Bought for ${money(o.counter_cents!)}`)}>
                    Accept {money(o.counter_cents)}
                  </Button>
                )}
                <Button size="sm" variant="ghost" disabled={busy === o.id} onClick={() => void act(o.id, "decline", undefined, "Offer withdrawn")}>
                  {o.status === "countered" ? "No thanks" : "Withdraw"}
                </Button>
              </div>
            )}
          </li>
        );
      })}
      {data && !list.length && <li className="text-sm text-itv-muted">No offers yet.</li>}
    </ul>
  );
}
