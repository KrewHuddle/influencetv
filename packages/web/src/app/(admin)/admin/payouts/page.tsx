"use client";
import { useState } from "react";
import useSWR from "swr";
import { api, swrFetcher } from "@/lib/api";
import { money } from "@/lib/rateCard";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";

type Hold = "no_payout_account" | "payouts_not_ready" | "suspended" | "below_minimum" | null;
interface Owed {
  channelId: string; name: string; owedCents: number; availableCents: number; settlingCents: number; hold: Hold;
}
interface Payout {
  id: string; channel_name: string; amount_cents: number; status: "sending" | "paid" | "failed";
  failure_reason: string | null; run_month: string | null; created_at: string; paid_at: string | null;
}
interface Data { owed: Owed[]; history: Payout[]; minimumCents: number; holdDays: number; nextPayoutDate: string }

const HOLD: Record<Exclude<Hold, null>, string> = {
  no_payout_account: "Payouts not connected",
  payouts_not_ready: "Stripe still checking their details",
  suspended: "Channel suspended",
  below_minimum: "Under the minimum",
};
const day = (d: string) => new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

export default function AdminPayoutsPage() {
  const { data, mutate } = useSWR<Data>("/api/billing/admin/payouts", swrFetcher, { shouldRetryOnError: false });
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const run = async (channelId?: string) => {
    setBusy(channelId ?? "all");
    setMsg(null);
    try {
      const r = await api.post("/api/billing/admin/payouts/run", channelId ? { channelId } : {});
      const results = (r.data?.data?.results ?? []) as { status: string; amountCents: number; reason?: string }[];
      const paid = results.filter((x) => x.status === "paid");
      const failed = results.filter((x) => x.status === "failed");
      setMsg(
        results.length === 0
          ? "No channel could be paid right now."
          : `${paid.length} paid (${money(paid.reduce((n, x) => n + x.amountCents, 0))})` +
              (failed.length ? `, ${failed.length} failed: ${failed.map((f) => f.reason).join("; ")}` : "") +
              results.filter((x) => x.status === "skipped").map((x) => ` · skipped: ${x.reason}`).join("")
      );
      void mutate();
    } catch (e) {
      setMsg((e as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message ?? "That didn’t work.");
    }
    setBusy(null);
  };

  const owed = data?.owed ?? [];
  const ready = owed.filter((o) => o.hold === null);

  return (
    <div className="px-6 py-6">
      <h1 className="text-[22px] font-black">Channel Payouts</h1>
      <p className="mb-6 mt-1 max-w-3xl text-[13px] text-itv-muted">
        Each channel&rsquo;s share of paid ad money goes to its Stripe payout account on the 1st of every month
        {data ? ` (next: ${day(data.nextPayoutDate)})` : ""}. Money is paid once the advertiser&rsquo;s payment is{" "}
        {data?.holdDays ?? 7} days old, and only when a channel is owed at least {money(data?.minimumCents ?? 2500)}.
      </p>

      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h2 className="text-[16px] font-black">Owed now</h2>
        <Button size="sm" disabled={!ready.length} isLoading={busy === "all"} onClick={() => void run()}>
          Pay everyone ready now
        </Button>
      </div>
      {msg ? <p className="mb-3 border border-itv-border px-3 py-2 text-[13px]">{msg}</p> : null}
      {owed.length === 0 ? (
        <p className="mb-8 text-[13px] text-itv-faint">No channel is owed anything right now.</p>
      ) : (
        <div className="mb-8 divide-y divide-itv-border border border-itv-border">
          {owed.map((o) => (
            <div key={o.channelId} className="flex flex-wrap items-center gap-4 bg-itv-surface p-4">
              <div className="min-w-[200px] flex-1">
                <p className="text-[14px] font-bold">{o.name}</p>
                <p className="text-[12px] text-itv-muted">
                  {money(o.availableCents)} ready{o.settlingCents ? ` · ${money(o.settlingCents)} still settling` : ""}
                </p>
              </div>
              <p className="font-mono text-[16px] font-black">{money(o.owedCents)}</p>
              {o.hold ? (
                <Badge tone="neutral">{HOLD[o.hold]}</Badge>
              ) : (
                <Button size="sm" variant="subtle" isLoading={busy === o.channelId} onClick={() => void run(o.channelId)}>
                  Pay now
                </Button>
              )}
            </div>
          ))}
        </div>
      )}

      <h2 className="mb-3 text-[16px] font-black">Payout history</h2>
      {(data?.history ?? []).length === 0 ? (
        <p className="text-[13px] text-itv-faint">No payouts yet.</p>
      ) : (
        <div className="divide-y divide-itv-border border border-itv-border">
          {data!.history.map((p) => (
            <div key={p.id} className="flex flex-wrap items-center gap-4 bg-itv-surface p-4 text-[13px]">
              <span className="min-w-[180px] flex-1 font-bold">{p.channel_name}</span>
              <span className="text-itv-muted">{day(p.paid_at ?? p.created_at)}{p.run_month ? " · monthly run" : " · paid by hand"}</span>
              <span className="font-mono font-black">{money(p.amount_cents)}</span>
              {p.status === "paid" ? (
                <Badge tone="neutral">Paid</Badge>
              ) : p.status === "failed" ? (
                <span className="text-itv-live" title={p.failure_reason ?? undefined}>Failed · will retry next run</span>
              ) : (
                <Badge tone="neutral">Sending</Badge>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
