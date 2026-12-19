"use client";
import Link from "next/link";
import useSWR from "swr";
import { useState } from "react";
import { apiPost, swrFetcher } from "@/lib/api";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";

interface Order {
  id: string;
  order_number: string;
  status: string;
  subtotal_cents: number;
  refunded_cents: number;
  tracking_number: string | null;
  shipping_carrier: string | null;
  created_at: string;
  seller_name: string | null;
  items: Array<{ title: string; quantity: number; thumbnail_url: string | null }>;
  my_rating?: number | null;
}

const money = (c: number) => `$${(c / 100).toFixed(2)}`;

export default function MyOrdersPage() {
  const { user } = useAuth();
  const { data, mutate } = useSWR<{ items: Order[] }>(user ? "/api/shop/my-orders" : null, swrFetcher, {
    shouldRetryOnError: false,
  });
  const [busy, setBusy] = useState<string | null>(null);
  const rate = async (id: string, stars: number) => {
    const comment = window.prompt("Anything to say about the seller? (optional)", "") ?? "";
    await apiPost(`/api/shop/orders/${id}/rating`, { stars, comment: comment.trim() || undefined }).catch(() => undefined);
    await mutate();
  };
  // The seller is paid once the buyer says it arrived (or tracking shows it).
  const received = async (id: string) => {
    setBusy(id);
    try {
      await apiPost(`/api/shop/orders/${id}/received`);
      await mutate();
    } finally {
      setBusy(null);
    }
  };

  if (!user)
    return (
      <div className="grid min-h-[50vh] place-items-center">
        <Link href="/login"><Button>Sign in</Button></Link>
      </div>
    );

  return (
    <div className="mx-auto max-w-2xl px-6 py-8">
      <h1 className="mb-6 font-display text-2xl">My orders</h1>
      <div className="space-y-2">
        {(data?.items ?? []).map((o) => (
          <div key={o.id} className="rounded-lg border border-itv-border bg-itv-surface p-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-sm font-medium">{o.order_number}</p>
                <p className="text-xs text-itv-muted">
                  {money(o.subtotal_cents)} · {o.seller_name ?? "Seller"} · {new Date(o.created_at).toLocaleDateString()}
                </p>
              </div>
              <Badge>{o.status}</Badge>
            </div>
            <ul className="mt-2 space-y-1 text-sm">
              {o.items.map((i, n) => (
                <li key={n}>
                  {i.quantity} × {i.title}
                </li>
              ))}
            </ul>
            {o.tracking_number && (
              <p className="mt-2 text-xs text-itv-faint">
                {o.shipping_carrier ?? "Tracking"}: {o.tracking_number}
              </p>
            )}
            {o.refunded_cents > 0 && <p className="mt-2 text-xs text-itv-faint">Refunded {money(o.refunded_cents)}</p>}
            {["shipped", "delivered"].includes(o.status) && (
              <div className="mt-3 flex items-center gap-1 text-sm" role="group" aria-label="Rate the seller">
                <span className="mr-1 text-xs text-itv-muted">{o.my_rating ? "Your rating:" : "Rate the seller:"}</span>
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    aria-label={`${n} star${n === 1 ? "" : "s"}`}
                    onClick={() => void rate(o.id, n)}
                    className={n <= (o.my_rating ?? 0) ? "text-itv-gold" : "text-itv-faint hover:text-itv-gold"}
                  >
                    ★
                  </button>
                ))}
              </div>
            )}
            {o.status === "shipped" && (
              <div className="mt-3 flex items-center gap-3">
                <Button size="sm" disabled={busy === o.id} onClick={() => void received(o.id)}>
                  I got it
                </Button>
                <span className="text-xs text-itv-faint">Tap when it arrives so the seller gets paid.</span>
              </div>
            )}
          </div>
        ))}
        {data && !data.items.length && <p className="text-sm text-itv-muted">No orders yet.</p>}
      </div>
    </div>
  );
}
