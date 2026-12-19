"use client";
import { useState } from "react";
import Link from "next/link";
import useSWR from "swr";
import { api, swrFetcher } from "@/lib/api";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/components/ui/Toast";
import { Button } from "@/components/ui/Button";

interface SellerMe {
  status: "none" | "pending" | "approved" | "rejected" | "suspended";
  businessName: string | null;
  about: string | null;
  reviewNote: string | null;
  payouts: { connected: boolean; chargesEnabled: boolean; detailsSubmitted: boolean; ready?: boolean };
  feePercent: number;
}

const errMsg = (e: unknown, fallback: string) =>
  (e as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message ?? fallback;

export default function SellPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const { data, mutate } = useSWR<SellerMe>(user ? "/api/sellers/me" : null, swrFetcher, { shouldRetryOnError: false });
  const [businessName, setBusinessName] = useState("");
  const [about, setAbout] = useState("");
  const [busy, setBusy] = useState(false);

  const apply = async () => {
    setBusy(true);
    try {
      await api.post("/api/sellers/apply", { businessName, about });
      toast({ title: "Application sent", description: "We'll email you when it's reviewed." });
      void mutate();
    } catch (e) {
      toast({ title: "Couldn't apply", description: errMsg(e, "Try again."), variant: "error" });
    } finally {
      setBusy(false);
    }
  };

  const connect = async () => {
    setBusy(true);
    try {
      const r = await api.post<{ url: string }>("/api/sellers/connect");
      window.location.href = r.data.url;
    } catch (e) {
      toast({ title: "Couldn't open payouts", description: errMsg(e, "Try again."), variant: "error" });
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-xl px-6 py-10">
      <p className="itv-eyebrow text-itv-accent">Haggle TV</p>
      <h1 className="mt-1 font-display text-3xl">Sell on Influence TV</h1>
      <p className="mt-2 text-sm text-itv-muted">
        Put your products in front of viewers on the website, phones and TV. Viewers scan a QR code on screen and buy on
        their phone. You keep the sale minus a {data?.feePercent ?? 12}% network fee and card processing.
      </p>

      {!user && (
        <div className="mt-6 flex flex-wrap gap-3">
          <Link href="/register?next=/sell"><Button>Create a free account to apply</Button></Link>
          <Link href="/login?next=/sell"><Button variant="subtle">I have an account</Button></Link>
        </div>
      )}

      {user && data && (data.status === "none" || data.status === "rejected") && (
        <div className="mt-6 space-y-3">
          {data.status === "rejected" && (
            <p className="rounded border border-itv-border bg-itv-surface p-3 text-sm">
              Your last application wasn&apos;t approved.{data.reviewNote ? ` ${data.reviewNote}` : ""} You can apply again.
            </p>
          )}
          <label className="block text-sm">
            Business or shop name
            <input
              value={businessName}
              onChange={(e) => setBusinessName(e.target.value)}
              className="mt-1 w-full rounded border border-itv-border bg-itv-bg px-3 py-2"
            />
          </label>
          <label className="block text-sm">
            What do you sell?
            <textarea
              value={about}
              onChange={(e) => setAbout(e.target.value)}
              rows={4}
              className="mt-1 w-full rounded border border-itv-border bg-itv-bg px-3 py-2"
            />
          </label>
          <Button disabled={busy || businessName.trim().length < 2 || about.trim().length < 10} onClick={apply}>
            Apply to sell
          </Button>
        </div>
      )}

      {user && data?.status === "pending" && (
        <div className="mt-6 space-y-3 rounded border border-itv-border bg-itv-surface p-4 text-sm">
          <p><strong>Application received.</strong> We review new shops within a few days.</p>
          {!data.payouts.detailsSubmitted && <p>While you wait, you can set up payouts so you&apos;re ready to sell.</p>}
          <Button variant="subtle" disabled={busy} onClick={connect}>
            {data.payouts.detailsSubmitted ? "Payout dashboard" : "Set up payouts"}
          </Button>
        </div>
      )}

      {user && data?.status === "approved" && (
        <div className="mt-6 space-y-3 rounded border border-itv-border bg-itv-surface p-4 text-sm">
          <p><strong>You&apos;re approved to sell.</strong></p>
          {data.payouts.ready ? (
            <p>Payouts are on. You can sell, go live on Haggle TV and run auctions.</p>
          ) : data.payouts.detailsSubmitted ? (
            <p>Stripe is still checking your details. You can sell as soon as it finishes; open the payout dashboard to see if it needs anything else.</p>
          ) : (
            <p><strong>One step left:</strong> set up payouts so you can get paid. You can&apos;t sell, go live or run auctions until it&apos;s done.</p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy} onClick={connect}>
              {data.payouts.detailsSubmitted ? "Payout dashboard" : "Set up payouts"}
            </Button>
            <Link href="/studio/shop"><Button variant="subtle">Add products</Button></Link>
            <Link href="/studio/shop/orders"><Button variant="ghost">Orders</Button></Link>
          </div>
        </div>
      )}

      {user && data?.status === "suspended" && (
        <p className="mt-6 rounded border border-itv-border bg-itv-surface p-4 text-sm">
          Your shop is paused. Email support to talk with us.
        </p>
      )}
    </div>
  );
}
