"use client";
import { useEffect, useState } from "react";
import useSWR from "swr";
import { api, swrFetcher } from "@/lib/api";
import { useToast } from "@/components/ui/Toast";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";

interface Summary {
  slug: string;
  enabled: boolean;
  message: string | null;
  payoutsReady: boolean;
  feePercent: number;
  totals: { gifts: number; gross: number; fees: number; refunded: number; givers: number; month: number };
  recent: Array<{
    id: string; donor_name: string | null; donor_email: string | null; note: string | null;
    amount_cents: number; fee_cents: number; refunded_cents: number; status: string; source: string; created_at: string;
  }>;
}

const money = (c: number) => `$${(c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Church / ministry giving for a channel: turn it on, see gifts. */
export function GivingTab({ channelId, canManage, goTo }: { channelId: string; canManage: boolean; goTo: (tab: string) => void }) {
  const { toast } = useToast();
  const { data, mutate } = useSWR<Summary>(`/api/giving/channels/${channelId}/summary`, swrFetcher, { shouldRetryOnError: false });
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => setMessage(data?.message ?? ""), [data?.message]);

  if (!data) return <p className="text-sm text-itv-muted">Loading…</p>;

  const save = async (patch: { enabled?: boolean; message?: string | null }) => {
    setBusy(true);
    try {
      await api.patch(`/api/giving/channels/${channelId}`, patch);
      toast({ title: "Saved" });
      void mutate();
    } catch {
      toast({ title: "Couldn't save", variant: "error" });
    } finally {
      setBusy(false);
    }
  };

  const link = typeof window !== "undefined" ? `${window.location.origin}/give/${data.slug}` : `/give/${data.slug}`;
  const t = data.totals;

  return (
    <div className="space-y-6">
      <section className="rounded-lg border border-itv-border bg-itv-surface p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold">Giving</h2>
            <p className="text-sm text-itv-muted">
              Let viewers give to your church or ministry from the website, their phone, or by scanning the code on the TV.
              Gifts go to your payout account. Influence TV keeps {data.feePercent}%, plus the card fee (about 2.9% + 30¢).
            </p>
          </div>
          <Badge>{data.enabled ? (data.payoutsReady ? "On" : "On, waiting for payouts") : "Off"}</Badge>
        </div>
        {!data.payoutsReady && (
          <p className="mt-3 text-sm">
            Set up payouts first so gifts have somewhere to go.{" "}
            <button className="font-bold text-itv-accent" onClick={() => goTo("plan")}>Plan & payouts →</button>
          </p>
        )}
        {canManage && (
          <div className="mt-4 space-y-3">
            <label className="block text-sm">
              Message on your Give page (optional)
              <textarea
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                rows={2}
                maxLength={500}
                placeholder="Thank you for supporting the ministry…"
                className="mt-1 w-full rounded border border-itv-border bg-itv-bg px-3 py-2"
              />
            </label>
            <div className="flex flex-wrap gap-2">
              <Button disabled={busy} onClick={() => save({ enabled: !data.enabled, message: message.trim() || null })}>
                {data.enabled ? "Turn giving off" : "Turn giving on"}
              </Button>
              {data.enabled && (
                <Button variant="subtle" disabled={busy} onClick={() => save({ message: message.trim() || null })}>
                  Save message
                </Button>
              )}
            </div>
          </div>
        )}
        {data.enabled && (
          <p className="mt-4 text-sm">
            Your Give link:{" "}
            <a href={link} target="_blank" rel="noopener" className="font-bold text-itv-accent">{link}</a>
          </p>
        )}
      </section>

      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          ["This month", money(t?.month ?? 0)],
          ["All time", money((t?.gross ?? 0) - (t?.refunded ?? 0))],
          ["Gifts", String(t?.gifts ?? 0)],
          ["Givers", String(t?.givers ?? 0)],
        ].map(([label, value]) => (
          <div key={label} className="rounded-lg border border-itv-border bg-itv-surface p-4">
            <p className="text-xs uppercase tracking-wide text-itv-muted">{label}</p>
            <p className="mt-1 text-xl font-bold">{value}</p>
          </div>
        ))}
      </section>

      <section>
        <h3 className="mb-2 text-sm font-bold">Recent gifts</h3>
        <div className="space-y-2">
          {data.recent.map((d) => (
            <div key={d.id} className="flex flex-wrap items-start justify-between gap-2 rounded border border-itv-border bg-itv-surface p-3 text-sm">
              <div>
                <p className="font-medium">{d.donor_name || d.donor_email || "Anonymous"}</p>
                <p className="text-xs text-itv-muted">
                  {new Date(d.created_at).toLocaleString()} · {d.source}
                </p>
                {d.note && <p className="mt-1 text-xs">“{d.note}”</p>}
              </div>
              <div className="text-right">
                <p className="font-bold">{money(d.amount_cents)}</p>
                <p className="text-xs text-itv-faint">
                  {d.status === "failed" ? "Payment failed" : d.refunded_cents ? `Refunded ${money(d.refunded_cents)}` : `You get ${money(d.amount_cents - d.fee_cents)} before card fee`}
                </p>
              </div>
            </div>
          ))}
          {!data.recent.length && <p className="text-sm text-itv-muted">No gifts yet.</p>}
        </div>
      </section>
    </div>
  );
}
