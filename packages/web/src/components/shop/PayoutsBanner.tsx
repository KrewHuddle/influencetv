"use client";

import { useState } from "react";
import useSWR from "swr";
import { api, swrFetcher } from "@/lib/api";
import { Button } from "@/components/ui/Button";

interface SellerMe {
  status: string;
  payouts: { connected: boolean; detailsSubmitted: boolean; ready?: boolean };
}

/** "Finish payouts setup": shown to sellers Stripe can't pay yet. Selling, going live and auctions wait for it. */
export function PayoutsBanner() {
  const { data } = useSWR<SellerMe>("/api/sellers/me", swrFetcher, { shouldRetryOnError: false, revalidateOnFocus: true });
  const [busy, setBusy] = useState(false);
  if (!data || data.status !== "approved" || data.payouts.ready) return null;
  const open = async () => {
    setBusy(true);
    try {
      const r = await api.post("/api/sellers/connect");
      window.location.href = r.data.data.url;
    } catch {
      setBusy(false);
    }
  };
  return (
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border border-itv-live bg-itv-surface p-4 text-[13px]">
      <div>
        <p className="font-extrabold">Finish payouts setup to start selling</p>
        <p className="mt-0.5 text-itv-muted">
          {data.payouts.detailsSubmitted
            ? "Stripe is still checking your details. Selling, going live and auctions open as soon as it's done."
            : "Add your bank details with Stripe so you get paid. Until then, buyers can't check out and you can't go live or run auctions."}
        </p>
      </div>
      <Button size="sm" onClick={open} disabled={busy}>
        {busy ? "Opening…" : data.payouts.detailsSubmitted ? "Open payout dashboard" : "Set up payouts"}
      </Button>
    </div>
  );
}
