"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { apiGet, apiPost } from "@/lib/api";
import { useSocket } from "@/hooks/useSocket";
import { useAuth } from "@/hooks/useAuth";

interface FlashSale {
  id: string;
  product_id: string;
  title: string;
  thumbnail_url?: string | null;
  sale_price_cents: number;
  base_price_cents: number;
  ends_at: string;
}
interface Giveaway {
  giveawayId: string;
  title: string;
  endsAt: number;
  entries: number;
  entered?: boolean;
}

const money = (c: number) => `$${(c / 100).toFixed(2)}`;
const clock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** Flash sales and giveaways running on a live channel, for viewers. */
export function LiveExtras({ channelId }: { channelId: string }) {
  const socket = useSocket();
  const { user } = useAuth();
  const router = useRouter();
  const [sale, setSale] = useState<FlashSale | null>(null);
  const [unitsLeft, setUnitsLeft] = useState<number | null>(null);
  const [give, setGive] = useState<Giveaway | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const loadSale = useCallback(() => {
    apiGet<{ sale: FlashSale | null; unitsRemaining: number | null }>(`/api/channels/${channelId}/flash-sale`)
      .then((r) => {
        setSale(r.sale);
        setUnitsLeft(r.unitsRemaining);
      })
      .catch(() => undefined);
  }, [channelId]);
  const loadGive = useCallback(() => {
    apiGet<{ giveaway: Giveaway | null }>(`/api/channels/${channelId}/giveaway`)
      .then((r) => setGive(r.giveaway))
      .catch(() => undefined);
  }, [channelId]);

  useEffect(() => {
    loadSale();
    loadGive();
  }, [loadSale, loadGive]);

  useEffect(() => {
    if (!sale && !give) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [sale, give]);

  useEffect(() => {
    if (!socket) return;
    socket.emit("join-channel", channelId);
    const onSaleStart = () => loadSale();
    const onSaleEnd = () => setSale(null);
    const onGiveStart = (p: Giveaway) => {
      setResult(null);
      setGive({ ...p, entered: false });
    };
    const onGiveEntries = (p: { giveawayId: string; entries: number }) =>
      setGive((g) => (g && g.giveawayId === p.giveawayId ? { ...g, entries: p.entries } : g));
    const onGiveEnd = (p: { giveawayId: string; winnerName: string | null; entries: number }) => {
      setGive(null);
      setResult(p.winnerName ? `🎉 ${p.winnerName} won the giveaway!` : "Giveaway ended with no entries.");
      setTimeout(() => setResult(null), 15000);
    };
    const onWon = (p: { title: string }) => setResult(`🎉 You won ${p.title}! Check your orders.`);
    socket.on("flash-sale-started", onSaleStart);
    socket.on("flash-sale-ended", onSaleEnd);
    socket.on("giveaway-started", onGiveStart);
    socket.on("giveaway-entries", onGiveEntries);
    socket.on("giveaway-ended", onGiveEnd);
    socket.on("giveaway-won", onWon);
    return () => {
      socket.off("flash-sale-started", onSaleStart);
      socket.off("flash-sale-ended", onSaleEnd);
      socket.off("giveaway-started", onGiveStart);
      socket.off("giveaway-entries", onGiveEntries);
      socket.off("giveaway-ended", onGiveEnd);
      socket.off("giveaway-won", onWon);
    };
  }, [socket, channelId, loadSale]);

  const enter = async () => {
    if (!give) return;
    if (!user) {
      router.push(`/login?returnTo=${encodeURIComponent(window.location.pathname)}`);
      return;
    }
    setBusy(true);
    setNote(null);
    try {
      const r = await apiPost<{ entries: number }>(`/api/giveaways/${give.giveawayId}/enter`);
      setGive({ ...give, entered: true, entries: r.entries });
    } catch (e) {
      const err = e as { response?: { status?: number; data?: { error?: { message?: string } } } };
      if (err.response?.status === 428) {
        router.push(`/account/payment?returnTo=${encodeURIComponent(window.location.pathname)}#shipping`);
        return;
      }
      setNote(err.response?.data?.error?.message ?? "Couldn't enter. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const saleLeft = sale ? Date.parse(sale.ends_at) - now : 0;
  const giveLeft = give ? give.endsAt - now : 0;
  if (!(sale && saleLeft > 0) && !give && !result) return null;

  return (
    <div className="pointer-events-none absolute right-3 top-12 z-20 flex w-64 flex-col gap-2">
      {sale && saleLeft > 0 && (
        <div className="pointer-events-auto border border-itv-accent bg-black/85 p-3">
          <p className="text-[10px] font-extrabold uppercase tracking-[1px] text-itv-accent">⚡ Flash sale · {clock(saleLeft)}</p>
          <p className="mt-1 line-clamp-2 text-[13px] font-semibold">{sale.title}</p>
          <p className="mt-1 text-sm">
            <span className="font-bold text-itv-cyan">{money(sale.sale_price_cents)}</span>{" "}
            <span className="text-xs text-itv-faint line-through">{money(sale.base_price_cents)}</span>
            {unitsLeft != null && <span className="ml-2 text-xs text-itv-muted">{unitsLeft} left</span>}
          </p>
          <Link
            href={`/shop/product/${sale.product_id}?c=${channelId}`}
            className="mt-2 block bg-itv-accent px-3 py-1.5 text-center text-[11px] font-extrabold uppercase tracking-[1px] text-itv-on-accent"
          >
            Buy now
          </Link>
        </div>
      )}
      {give && (
        <div className="pointer-events-auto border border-itv-cyan bg-black/85 p-3">
          <p className="text-[10px] font-extrabold uppercase tracking-[1px] text-itv-cyan">
            🎁 Giveaway · {giveLeft > 0 ? clock(giveLeft) : "Picking a winner…"}
          </p>
          <p className="mt-1 line-clamp-2 text-[13px] font-semibold">{give.title}</p>
          <p className="mt-1 text-xs text-itv-muted">{give.entries} entered · free to enter</p>
          {give.entered ? (
            <p className="mt-2 text-center text-xs font-bold text-itv-cyan">You&apos;re in. Good luck!</p>
          ) : (
            <button
              type="button"
              disabled={busy || giveLeft <= 0}
              onClick={() => void enter()}
              className="mt-2 w-full bg-itv-cyan px-3 py-1.5 text-[11px] font-extrabold uppercase tracking-[1px] text-black disabled:opacity-60"
            >
              {user ? "Enter giveaway" : "Sign in to enter"}
            </button>
          )}
          {note && <p className="mt-1 text-xs text-itv-accent">{note}</p>}
        </div>
      )}
      {result && <div className="pointer-events-auto bg-black/85 p-3 text-center text-sm font-bold">{result}</div>}
    </div>
  );
}
