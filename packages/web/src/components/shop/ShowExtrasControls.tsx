"use client";

import { useState } from "react";
import { apiPost } from "@/lib/api";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";

interface Product {
  id: string;
  title: string;
  base_price_cents: number;
}

const errMsg = (e: unknown, fallback: string) =>
  (e as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message ?? fallback;

/** Seller buttons during a show: run a flash sale or a giveaway on the selected product. */
export function ShowExtrasControls({
  channelId,
  liveShopId,
  product,
}: {
  channelId: string | null;
  liveShopId: string | null;
  product: Product | null;
}) {
  const { toast } = useToast();
  const [salePrice, setSalePrice] = useState("");
  const [saleSecs, setSaleSecs] = useState("60");
  const [units, setUnits] = useState("");
  const [giveSecs, setGiveSecs] = useState("60");
  const [giveTitle, setGiveTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [giveawayId, setGiveawayId] = useState<string | null>(null);

  const startSale = async () => {
    if (!product || !channelId) return;
    const cents = Math.round(Number(salePrice) * 100);
    if (!cents || cents >= product.base_price_cents) {
      toast({ title: `Set a sale price under $${(product.base_price_cents / 100).toFixed(2)}`, variant: "error" });
      return;
    }
    setBusy(true);
    try {
      const now = Date.now();
      await apiPost("/api/flash-sales", {
        productId: product.id,
        liveShopId: liveShopId ?? undefined,
        channelId,
        salePriceCents: cents,
        startsAt: new Date(now + 1000).toISOString(),
        endsAt: new Date(now + 1000 + Math.max(10, Number(saleSecs) || 60) * 1000).toISOString(),
        maxUnits: units ? Math.max(1, Math.round(Number(units))) : undefined,
      });
      toast({ title: "Flash sale is on", description: `${product.title} for $${(cents / 100).toFixed(2)}` });
    } catch (e) {
      toast({ title: "Couldn't start the flash sale", description: errMsg(e, "Try again."), variant: "error" });
    } finally {
      setBusy(false);
    }
  };

  const startGiveaway = async () => {
    if (!channelId) return;
    setBusy(true);
    try {
      const r = await apiPost<{ giveaway: { id: string } }>("/api/giveaways", {
        channelId,
        liveShopId: liveShopId ?? undefined,
        productId: product?.id,
        title: giveTitle.trim() || undefined,
        durationSeconds: Math.max(15, Math.min(600, Number(giveSecs) || 60)),
      });
      setGiveawayId(r.giveaway.id);
      toast({ title: "Giveaway started", description: "Viewers tap Enter on the stream." });
    } catch (e) {
      toast({ title: "Couldn't start the giveaway", description: errMsg(e, "Try again."), variant: "error" });
    } finally {
      setBusy(false);
    }
  };

  const endGiveaway = async () => {
    if (!giveawayId) return;
    try {
      await apiPost(`/api/giveaways/${giveawayId}/end`);
      setGiveawayId(null);
      toast({ title: "Picking a winner…" });
    } catch (e) {
      toast({ title: "Couldn't end it", description: errMsg(e, "Try again."), variant: "error" });
    }
  };

  const field = "w-20 rounded border border-itv-border bg-itv-bg px-2 py-1 text-sm";
  return (
    <div className="space-y-4 rounded-lg border border-itv-border bg-itv-surface p-4">
      <p className="text-[11px] font-medium uppercase tracking-wide text-itv-faint">Show extras</p>
      {!channelId && <p className="text-xs text-itv-muted">Pick the channel you&apos;re live on first.</p>}

      <div className="space-y-2">
        <p className="text-sm font-semibold">⚡ Flash sale {product ? `· ${product.title}` : ""}</p>
        <div className="flex flex-wrap items-center gap-2 text-xs text-itv-muted">
          <label className="flex items-center gap-1">
            $<input aria-label="Sale price" inputMode="decimal" value={salePrice} onChange={(e) => setSalePrice(e.target.value)} className={field} placeholder="9.99" />
          </label>
          <label className="flex items-center gap-1">
            for <input aria-label="Seconds" inputMode="numeric" value={saleSecs} onChange={(e) => setSaleSecs(e.target.value)} className={field} /> sec
          </label>
          <label className="flex items-center gap-1">
            only <input aria-label="Units, blank for no limit" inputMode="numeric" value={units} onChange={(e) => setUnits(e.target.value)} className={field} placeholder="any" /> units
          </label>
          <Button size="sm" disabled={busy || !product || !channelId} onClick={() => void startSale()}>
            Start flash sale
          </Button>
        </div>
        {!product && <p className="text-[11px] text-itv-faint">Select a product above first.</p>}
      </div>

      <div className="space-y-2">
        <p className="text-sm font-semibold">🎁 Giveaway {product ? `· ${product.title}` : ""}</p>
        <div className="flex flex-wrap items-center gap-2 text-xs text-itv-muted">
          {!product && (
            <input
              aria-label="What you're giving away"
              value={giveTitle}
              onChange={(e) => setGiveTitle(e.target.value)}
              placeholder="What are you giving away?"
              className="min-w-[12rem] flex-1 rounded border border-itv-border bg-itv-bg px-2 py-1 text-sm"
            />
          )}
          <label className="flex items-center gap-1">
            for <input aria-label="Seconds" inputMode="numeric" value={giveSecs} onChange={(e) => setGiveSecs(e.target.value)} className={field} /> sec
          </label>
          {giveawayId ? (
            <Button size="sm" variant="subtle" onClick={() => void endGiveaway()}>
              End now &amp; pick winner
            </Button>
          ) : (
            <Button size="sm" disabled={busy || !channelId || (!product && !giveTitle.trim())} onClick={() => void startGiveaway()}>
              Start giveaway
            </Button>
          )}
        </div>
        <p className="text-[11px] text-itv-faint">Free to enter. A random viewer wins; a product winner shows up in your orders to ship (you pay shipping).</p>
      </div>
    </div>
  );
}
