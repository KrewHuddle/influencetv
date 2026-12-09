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
        {state.status && state.status !== "active" ? <> · {state.status.replace("_", " ")}</> : null} · you keep{" "}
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
    </div>
  );
}
