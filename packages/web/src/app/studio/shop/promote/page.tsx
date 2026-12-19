"use client";
import { useMemo, useState } from "react";
import useSWR from "swr";
import { api, swrFetcher } from "@/lib/api";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/components/ui/Toast";
import { Button } from "@/components/ui/Button";

interface Product { id: string; title: string; thumbnail_url?: string | null; status?: string }
interface Promotion {
  id: string; name: string; target: "network" | "channel" | "show"; status: string; cpm_cents: number;
  paid_cents: number; refunded_cents: number; spent_cents: number; views: number; clicks: number;
  product_title: string; thumbnail_url: string | null; channel_name: string | null; show_title: string | null;
}
interface Targets { channels: { id: string; name: string }[]; shows: { id: string; title: string; channel_name: string }[] }
interface Pricing { cpmCents: Record<"network" | "channel" | "show", number>; minCents: number; maxCents: number }

const money = (c: number) => `$${(c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const errMsg = (e: unknown) => (e as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message;
const field = "h-10 w-full border border-itv-border bg-itv-surface2 px-3 text-sm outline-none focus:border-itv-muted";
const label = "mb-1.5 block text-xs font-medium uppercase tracking-wide text-itv-muted";

export default function PromoteProductsPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const { data: pricing } = useSWR<Pricing>("/api/product-promotions/pricing", swrFetcher);
  const { data: targets } = useSWR<Targets>("/api/advertisers/targets", swrFetcher);
  const { data: mine, mutate } = useSWR<{ promotions: Promotion[] }>(user ? "/api/product-promotions/mine" : null, swrFetcher);
  const { data: prods } = useSWR<{ items: Product[] }>(user ? `/api/shop/products?sellerId=${user.id}&limit=100` : null, swrFetcher);
  const products = useMemo(() => (prods?.items ?? []).filter((p) => !p.status || p.status === "approved"), [prods]);

  const [productId, setProductId] = useState("");
  const [target, setTarget] = useState<"network" | "channel" | "show">("network");
  const [channelId, setChannelId] = useState("");
  const [showId, setShowId] = useState("");
  const [dollars, setDollars] = useState("50");
  const [busy, setBusy] = useState(false);

  const cpm = pricing?.cpmCents[target] ?? 800;
  const cents = Math.round(Number(dollars || 0) * 100);
  const views = cents > 0 ? Math.floor((cents * 1000) / cpm) : 0;
  const tooLow = cents < (pricing?.minCents ?? 5000);

  const start = async () => {
    setBusy(true);
    try {
      const r = await api.post("/api/product-promotions", {
        productId,
        target,
        ...(target === "channel" ? { channelId } : {}),
        ...(target === "show" ? { showId } : {}),
        amountCents: cents,
      });
      window.location.href = r.data.data.checkoutUrl;
    } catch (e) {
      toast({ title: "Couldn't start the promotion", description: errMsg(e) ?? "Try again.", variant: "error" });
      setBusy(false);
    }
  };
  const act = async (p: Promotion, action: "pause" | "resume" | "add-funds") => {
    try {
      if (action === "add-funds") {
        const amt = window.prompt("Add how much? (dollars, $50 or more)", "50");
        if (!amt) return;
        const r = await api.post(`/api/product-promotions/${p.id}/add-funds`, { amountCents: Math.round(Number(amt) * 100) });
        window.location.href = r.data.data.checkoutUrl;
        return;
      }
      await api.post(`/api/product-promotions/${p.id}/${action}`);
      void mutate();
    } catch (e) {
      toast({ title: "Couldn't update it", description: errMsg(e) ?? "Try again.", variant: "error" });
    }
  };

  return (
    <div className="max-w-3xl px-6 py-6">
      <h1 className="font-display text-2xl">Promote a product</h1>
      <p className="mt-1 text-sm text-itv-muted">
        Your product shows up as a card over shows while they play, on the website, phones, live channels and TVs. Viewers tap
        it (or scan it on TV) to buy. You pay per 1,000 times the card is seen, from a budget you set; it stops when the budget is used.
      </p>

      <div className="mt-6 space-y-4 border border-itv-border bg-itv-surface p-5">
        <label className="block">
          <span className={label}>Product</span>
          <select value={productId} onChange={(e) => setProductId(e.target.value)} className={field}>
            <option value="">Choose one of your approved products</option>
            {products.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
          </select>
        </label>
        <div>
          <span className={label}>Where it shows</span>
          <div className="grid gap-2 sm:grid-cols-3">
            {(["network", "channel", "show"] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTarget(t)}
                aria-pressed={target === t}
                className={`border px-3 py-3 text-left text-[13px] ${target === t ? "border-itv-accent bg-itv-surface3" : "border-itv-border hover:border-itv-muted"}`}
              >
                <span className="block font-bold">{t === "network" ? "All of Influence TV" : t === "channel" ? "One channel" : "One show"}</span>
                <span className="block text-[11px] text-itv-muted">{money(pricing?.cpmCents[t] ?? 0)} per 1,000 views</span>
              </button>
            ))}
          </div>
        </div>
        {target === "channel" && (
          <select value={channelId} onChange={(e) => setChannelId(e.target.value)} className={field}>
            <option value="">Choose a channel</option>
            {(targets?.channels ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        )}
        {target === "show" && (
          <select value={showId} onChange={(e) => setShowId(e.target.value)} className={field}>
            <option value="">Choose a show</option>
            {(targets?.shows ?? []).map((s) => <option key={s.id} value={s.id}>{s.title} · {s.channel_name}</option>)}
          </select>
        )}
        <label className="block">
          <span className={label}>Budget (dollars)</span>
          <input type="number" min={50} step={10} value={dollars} onChange={(e) => setDollars(e.target.value)} className={field} />
          <span className="mt-1 block text-[12px] text-itv-muted">
            {tooLow ? `At least ${money(pricing?.minCents ?? 5000)}.` : `About ${views.toLocaleString()} card views.`}
          </span>
        </label>
        <Button
          disabled={busy || !productId || tooLow || (target === "channel" && !channelId) || (target === "show" && !showId)}
          onClick={start}
        >
          {busy ? "Opening checkout…" : `Pay ${money(cents)} and start`}
        </Button>
        {!products.length ? <p className="text-[12px] text-itv-muted">Add a product in Studio → Shop first (it needs to be approved).</p> : null}
      </div>

      <h2 className="mt-10 text-[13px] font-extrabold">Your promotions</h2>
      {mine?.promotions?.length ? (
        <div className="mt-3 space-y-2">
          {mine.promotions.map((p) => {
            const budget = p.paid_cents - p.refunded_cents;
            return (
              <div key={p.id} className="flex flex-wrap items-center gap-3 border border-itv-border bg-itv-surface p-3 text-[13px]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={p.thumbnail_url || "/placeholder.svg"} alt="" className="h-12 w-12 bg-itv-bg object-contain" />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-bold">{p.product_title}</p>
                  <p className="text-[12px] text-itv-muted">
                    {p.target === "network" ? "All of Influence TV" : p.target === "channel" ? p.channel_name : p.show_title} · {p.status}
                    {" · "}
                    {p.views.toLocaleString()} views · {p.clicks.toLocaleString()} taps · {money(p.spent_cents)} of {money(budget)} used
                  </p>
                </div>
                <div className="flex gap-2">
                  {p.status === "active" && <Button size="sm" variant="ghost" onClick={() => act(p, "pause")}>Pause</Button>}
                  {p.status === "paused" && <Button size="sm" variant="ghost" onClick={() => act(p, "resume")}>Resume</Button>}
                  <Button size="sm" variant="subtle" onClick={() => act(p, "add-funds")}>Add budget</Button>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <p className="mt-2 text-[13px] text-itv-muted">None yet.</p>
      )}
    </div>
  );
}
