"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiPost } from "@/lib/api";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/Button";

/** Offer less than the price; the seller accepts, counters or declines within 24 hours. */
export function MakeOffer({ productId, priceCents }: { productId: string; priceCents: number }) {
  const { user } = useAuth();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(((priceCents * 0.85) / 100).toFixed(2));
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  const send = async () => {
    if (!user) {
      router.push(`/login?returnTo=${encodeURIComponent(window.location.pathname)}`);
      return;
    }
    setBusy(true);
    setNote(null);
    try {
      await apiPost(`/api/shop/products/${productId}/offers`, { amountCents: Math.round(Number(amount) * 100) });
      setSent(true);
    } catch (e) {
      const err = e as { response?: { status?: number; data?: { error?: { message?: string } } } };
      const back = encodeURIComponent(window.location.pathname);
      if (err.response?.status === 402) router.push(`/account/payment?returnTo=${back}`);
      else if (err.response?.status === 428) router.push(`/account/payment?returnTo=${back}#shipping`);
      else setNote(err.response?.data?.error?.message ?? "Couldn't send the offer.");
    } finally {
      setBusy(false);
    }
  };

  if (sent)
    return (
      <p className="mt-3 text-sm text-itv-cyan">
        Offer sent. If the seller accepts, your saved card is charged. See it in <a href="/account/offers" className="underline">My offers</a>.
      </p>
    );
  if (!open)
    return (
      <Button variant="subtle" className="mt-3" onClick={() => setOpen(true)}>
        Make an offer
      </Button>
    );
  return (
    <div className="mt-3 space-y-2">
      <div className="flex items-center gap-2">
        <span className="text-sm text-itv-muted">$</span>
        <input
          aria-label="Your offer"
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          className="w-28 rounded border border-itv-border bg-itv-bg px-3 py-2 text-sm"
        />
        <Button disabled={busy} onClick={() => void send()}>
          Send offer
        </Button>
      </div>
      <p className="text-[11px] text-itv-faint">If the seller accepts, your saved card is charged that amount plus shipping.</p>
      {note && <p className="text-xs text-itv-accent">{note}</p>}
    </div>
  );
}
