"use client";

import { useState } from "react";
import useSWR from "swr";
import { apiPost, swrFetcher } from "@/lib/api";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";

interface Item {
  id: string;
  title: string;
  starting_bid_cents: number;
  status: string;
  prebids: number;
}
interface Product {
  id: string;
  title: string;
  base_price_cents: number;
}

const money = (c: number) => `$${(c / 100).toFixed(2)}`;
const errMsg = (e: unknown, fallback: string) =>
  (e as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message ?? fallback;

/**
 * Auctions lined up for a show. Before the show, buyers can pre-bid on them
 * (on the show's page). During the show, Start runs each one; pre-bids open it.
 */
export function LinedUpItems({ showId, channelId, live }: { showId: string; channelId: string | null; live: boolean }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const { data, mutate } = useSWR<{ items: Item[] }>(`/api/shop/shows/${showId}`, swrFetcher, { refreshInterval: live ? 10000 : 0 });
  const { data: shop } = useSWR<{ products: Product[] }>(user ? `/api/shop/sellers/${user.id}/storefront` : null, swrFetcher);
  const [productId, setProductId] = useState("");
  const [start, setStart] = useState("1.00");
  const [secs, setSecs] = useState("60");
  const [busy, setBusy] = useState(false);

  const add = async () => {
    if (!productId) return;
    setBusy(true);
    try {
      await apiPost("/api/haggle/auctions", {
        productId,
        channelId: channelId ?? undefined,
        liveShopId: showId,
        startingBidCents: Math.max(100, Math.round(Number(start) * 100)),
        durationSeconds: Math.max(30, Math.min(300, Number(secs) || 60)),
      });
      setProductId("");
      void mutate();
    } catch (e) {
      toast({ title: "Couldn't add it", description: errMsg(e, "Try again."), variant: "error" });
    } finally {
      setBusy(false);
    }
  };

  const run = async (it: Item) => {
    setBusy(true);
    try {
      await apiPost(`/api/haggle/auctions/${it.id}/start`, {});
      toast({ title: `${it.title} is live`, description: it.prebids ? "Pre-bids opened the bidding." : undefined });
      void mutate();
    } catch (e) {
      toast({ title: "Couldn't start it", description: errMsg(e, "Try again."), variant: "error" });
    } finally {
      setBusy(false);
    }
  };

  const field = "rounded border border-itv-border bg-itv-bg px-2 py-1 text-sm";
  const items = data?.items ?? [];
  return (
    <div className="mt-2 space-y-2 border-l-2 border-itv-border pl-3">
      {items.map((it) => (
        <div key={it.id} className="flex flex-wrap items-center gap-2 text-xs">
          <span className="flex-1">
            {it.title} · starts {money(it.starting_bid_cents)}
            {it.prebids ? ` · ${it.prebids} pre-bid${it.prebids === 1 ? "" : "s"}` : ""}
            {it.status !== "scheduled" ? ` · ${it.status}` : ""}
          </span>
          {live && it.status === "scheduled" && (
            <Button size="sm" disabled={busy} onClick={() => void run(it)}>
              Start auction
            </Button>
          )}
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2 text-xs text-itv-muted">
        <select aria-label="Product" value={productId} onChange={(e) => setProductId(e.target.value)} className={`${field} max-w-[14rem]`}>
          <option value="">Add an item…</option>
          {(shop?.products ?? []).map((p) => (
            <option key={p.id} value={p.id}>
              {p.title}
            </option>
          ))}
        </select>
        starts $<input aria-label="Starting bid" inputMode="decimal" value={start} onChange={(e) => setStart(e.target.value)} className={`${field} w-16`} />
        for <input aria-label="Seconds" inputMode="numeric" value={secs} onChange={(e) => setSecs(e.target.value)} className={`${field} w-14`} /> sec
        <Button size="sm" variant="subtle" disabled={busy || !productId} onClick={() => void add()}>
          Line up
        </Button>
      </div>
    </div>
  );
}
