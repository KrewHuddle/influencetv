"use client";
import { useEffect, useState } from "react";
import useSWR from "swr";
import { Check } from "lucide-react";
import { apiPost, swrFetcher } from "@/lib/api";
import { money, type RateCard } from "@/lib/rateCard";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Spinner } from "@/components/ui/Spinner";

interface PlanState {
  plan: "partner" | "pro" | "plus";
  status: string | null;
  hasBilling: boolean;
  isPaying: boolean;
  comped?: boolean;
  compUntil?: string | null;
  access: "owner" | "manager" | "staff";
}

export function PlanTab({ channelId, canManage }: { channelId: string; canManage: boolean }) {
  const { data: card } = useSWR<RateCard>("/api/billing/rate-card", swrFetcher);
  const { data: state, mutate } = useSWR<PlanState>(`/api/billing/channels/${channelId}/plan`, swrFetcher);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [justUpgraded, setJustUpgraded] = useState(false);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("upgraded")) {
      setJustUpgraded(true);
      // The webhook can land a moment after the redirect.
      const t = setTimeout(() => void mutate(), 3000);
      return () => clearTimeout(t);
    }
  }, [mutate]);

  if (!card || !state) return <Spinner />;

  async function go(path: string, key: string, body?: unknown) {
    setBusy(key);
    setError(null);
    try {
      const res = await apiPost<{ url: string }>(path, body);
      window.location.href = res.url;
    } catch (e) {
      setError(
        (e as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message ??
          "That didn’t work. Please try again."
      );
      setBusy(null);
    }
  }

  const current = card.channelPlans.find((p) => p.id === state.plan);

  return (
    <div className="max-w-4xl">
      {justUpgraded ? (
        <p className="mb-5 border border-itv-success px-4 py-3 text-[13px]">
          Thanks! Your plan is active. It can take a few seconds to show here.
        </p>
      ) : null}
      <p className="mb-5 text-[13px] text-itv-muted">
        Your plan: <strong className="text-itv-text">{current?.name ?? state.plan}</strong>
        {state.comped ? (
          <>
            {" "}· free from Influence TV
            {state.compUntil
              ? ` until ${new Date(state.compUntil).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`
              : ""}
          </>
        ) : state.status && state.status !== "active" ? (
          <> · {state.status.replace("_", " ")}</>
        ) : null}{" "}
        · you keep{" "}
        {current?.adSharePercent ?? 40}% of ad money from your channel.
      </p>

      <div className="grid gap-px bg-itv-border md:grid-cols-3">
        {card.channelPlans.map((p) => {
          const isCurrent = p.id === state.plan;
          return (
            <div
              key={p.id}
              className={
                isCurrent
                  ? "flex flex-col border border-itv-border border-t-2 border-t-itv-accent bg-itv-surface px-5 py-6"
                  : "flex flex-col border border-itv-border bg-itv-bg px-5 py-6"
              }
            >
              <div className="flex items-center gap-2">
                <p className="font-display text-[10px] font-extrabold uppercase tracking-[2px] text-itv-faint">{p.name}</p>
                {isCurrent ? <Badge tone="neutral">Current</Badge> : null}
              </div>
              <p className="mt-3 font-mono text-[28px] font-black tabular-nums">
                {p.monthlyCents ? `${money(p.monthlyCents)}` : "Free"}
                {p.monthlyCents ? <span className="ml-1 text-[11px] font-normal text-itv-faint">/mo</span> : null}
              </p>
              <ul className="mt-3 flex flex-1 flex-col gap-2 text-[12px] text-itv-muted">
                {p.features.map((f) => (
                  <li key={f} className="flex gap-2">
                    <Check size={14} className="mt-0.5 shrink-0 text-itv-success" />
                    {f}
                  </li>
                ))}
              </ul>
              {canManage && p.id !== "partner" && !isCurrent ? (
                <Button
                  className="mt-5 w-full"
                  isLoading={busy === p.id}
                  onClick={() => go(`/api/billing/channels/${channelId}/plan`, p.id, { plan: p.id })}
                >
                  {state.hasBilling ? `Switch to ${p.name}` : `Upgrade to ${p.name}`}
                </Button>
              ) : null}
            </div>
          );
        })}
      </div>

      {error ? <p className="mt-4 text-[13px] text-itv-live">{error}</p> : null}

      {canManage && state.hasBilling ? (
        <Button
          variant="subtle"
          className="mt-5"
          isLoading={busy === "portal"}
          onClick={() => go(`/api/billing/channels/${channelId}/portal`, "portal")}
        >
          Manage billing, card and invoices
        </Button>
      ) : null}
      {!canManage ? (
        <p className="mt-5 text-[12px] text-itv-faint">Only the channel owner can change the plan.</p>
      ) : null}

      <Earnings channelId={channelId} />
    </div>
  );
}

interface EarningsData {
  owedCents: number;
  availableCents: number;
  settlingCents: number;
  hold: "no_payout_account" | "payouts_not_ready" | "suspended" | "below_minimum" | null;
  minimumCents: number;
  holdDays: number;
  nextPayoutDate: string;
  payouts: { id: string; amount_cents: number; status: string; created_at: string; paid_at: string | null }[];
}

const HOLD_TEXT = {
  no_payout_account: "Connect payouts in the Setup tab to get paid.",
  payouts_not_ready: "Stripe is still checking your payout details.",
  suspended: "Payouts are held while the channel is suspended.",
  below_minimum: "Payouts go out once you're owed at least the minimum.",
} as const;

function Earnings({ channelId }: { channelId: string }) {
  const { data } = useSWR<EarningsData>(`/api/billing/channels/${channelId}/earnings`, swrFetcher, {
    shouldRetryOnError: false,
  });
  if (!data) return null;
  const date = new Date(`${data.nextPayoutDate}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric" });
  return (
    <section className="mt-10">
      <h2 className="mb-1 text-[16px] font-black">Ad money and payouts</h2>
      <p className="mb-4 text-[12px] text-itv-muted">
        Paid to your bank on the 1st of each month, once the advertiser&rsquo;s payment is {data.holdDays} days old and you&rsquo;re owed at least {money(data.minimumCents)}.
      </p>
      <div className="grid gap-px bg-itv-border sm:grid-cols-3">
        <div className="bg-itv-surface p-4">
          <p className="text-[9px] font-extrabold uppercase tracking-[2px] text-itv-faint">Owed to you</p>
          <p className="mt-2 font-mono text-[22px] font-black">{money(data.owedCents)}</p>
        </div>
        <div className="bg-itv-surface p-4">
          <p className="text-[9px] font-extrabold uppercase tracking-[2px] text-itv-faint">In next payout</p>
          <p className="mt-2 font-mono text-[22px] font-black">{money(data.hold ? 0 : data.availableCents)}</p>
          <p className="text-[11px] text-itv-muted">{date}</p>
        </div>
        <div className="bg-itv-surface p-4">
          <p className="text-[9px] font-extrabold uppercase tracking-[2px] text-itv-faint">Still settling</p>
          <p className="mt-2 font-mono text-[22px] font-black">{money(data.settlingCents)}</p>
        </div>
      </div>
      {data.hold && data.owedCents > 0 ? <p className="mt-3 text-[12px] text-itv-warn">{HOLD_TEXT[data.hold]}</p> : null}
      {data.payouts.length ? (
        <ul className="mt-4 divide-y divide-itv-border border border-itv-border text-[13px]">
          {data.payouts.map((p) => (
            <li key={p.id} className="flex justify-between bg-itv-bg px-4 py-2">
              <span>{new Date(p.paid_at ?? p.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</span>
              <span className="font-mono font-bold">
                {money(p.amount_cents)} {p.status === "failed" ? "· failed, retrying next month" : p.status === "paid" ? "" : "· sending"}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
