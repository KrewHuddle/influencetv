"use client";
import { useState } from "react";
import useSWR from "swr";
import { api, swrFetcher } from "@/lib/api";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";

interface Embed { channel_id: string; channel_name: string; slug: string; status: string; allowed_domains: string[]; updated_at: string }
interface Order {
  id: string; channel_id: string; channel_name: string; app_name: string; platforms: string[]; notes: string | null;
  status: string; status_note: string | null; subscription_status: string | null; paid_at: string | null; created_at: string;
  owner_emails: string | null;
}
const STEPS = ["paid", "building", "in_review", "live", "canceled"] as const;
const LABEL: Record<string, string> = { paid: "Paid, not started", building: "Building", in_review: "With the app stores", live: "Live", canceled: "Cancelled" };
const PLATFORM: Record<string, string> = { fire_tv: "Fire TV", roku: "Roku", ios: "iPhone/iPad", android: "Android" };
const day = (d: string | null) => (d ? new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "");
const errMsg = (e: unknown) => (e as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message ?? "That didn’t work.";

export default function AdminWhiteLabelPage() {
  const { data, mutate } = useSWR<{ embeds: Embed[]; appOrders: Order[] }>("/api/whitelabel/admin", swrFetcher, { shouldRetryOnError: false });
  return (
    <div className="px-6 py-6">
      <h1 className="text-[22px] font-black">White-label</h1>
      <p className="mb-6 mt-1 max-w-3xl text-[13px] text-itv-muted">
        Channels that pay for Embed (their player on their own website) and the branded apps your team builds. Customers turn
        these on themselves from the White-label tab in their studio.
      </p>

      <h2 className="mb-3 text-[16px] font-black">Branded app orders</h2>
      {!data ? null : data.appOrders.length === 0 ? (
        <p className="mb-8 text-[13px] text-itv-faint">No paid orders yet.</p>
      ) : (
        <div className="mb-10 space-y-3">
          {data.appOrders.map((o) => <OrderCard key={o.id} o={o} onSaved={() => void mutate()} />)}
        </div>
      )}

      <h2 className="mb-3 text-[16px] font-black">Embed customers</h2>
      {!data ? null : data.embeds.length === 0 ? (
        <p className="text-[13px] text-itv-faint">No one has turned on Embed yet.</p>
      ) : (
        <div className="divide-y divide-itv-border border border-itv-border">
          {data.embeds.map((e) => (
            <div key={e.channel_id} className="flex flex-wrap items-center gap-4 bg-itv-surface p-4 text-[13px]">
              <span className="min-w-[180px] flex-1 font-bold">{e.channel_name}</span>
              <span className="text-itv-muted">{e.allowed_domains.length ? e.allowed_domains.join(", ") : "No websites listed yet"}</span>
              <Badge tone={["active", "trialing"].includes(e.status) ? "success" : e.status === "past_due" ? "warn" : "neutral"}>{e.status.replace("_", " ")}</Badge>
              <a href={`/embed/${e.slug}`} target="_blank" rel="noopener" className="text-[12px] text-itv-accent">Preview</a>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function OrderCard({ o, onSaved }: { o: Order; onSaved: () => void }) {
  const { toast } = useToast();
  const [status, setStatus] = useState(o.status);
  const [note, setNote] = useState(o.status_note ?? "");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await api.patch(`/api/whitelabel/admin/apps/${o.id}`, { status, statusNote: note.trim() || null });
      toast({ title: "Saved and the customer was emailed" });
      onSaved();
    } catch (e) {
      toast({ title: errMsg(e), variant: "error" });
    }
    setBusy(false);
  };
  return (
    <div className="border border-itv-border bg-itv-surface p-4 text-[13px]">
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-[15px] font-bold">{o.app_name}</p>
        <span className="text-itv-muted">{o.channel_name}{o.owner_emails ? ` · ${o.owner_emails}` : ""}</span>
        <Badge tone={o.status === "live" ? "success" : o.status === "canceled" ? "neutral" : "warn"}>{LABEL[o.status] ?? o.status}</Badge>
        {o.subscription_status && !["active", "trialing"].includes(o.subscription_status) ? <Badge tone="live">Billing: {o.subscription_status.replace("_", " ")}</Badge> : null}
      </div>
      <p className="mt-1 text-itv-muted">
        {o.platforms.map((p) => PLATFORM[p] ?? p).join(", ")} · paid {day(o.paid_at)}
      </p>
      {o.notes ? <p className="mt-2 whitespace-pre-line">“{o.notes}”</p> : null}
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <label className="block">
          <span className="mb-1 block text-[11px] uppercase tracking-wide text-itv-muted">Where it stands</span>
          <select value={status} onChange={(e) => setStatus(e.target.value)} className="rounded-md border border-itv-border bg-itv-bg px-2 py-1.5">
            {STEPS.map((s) => <option key={s} value={s}>{LABEL[s]}</option>)}
          </select>
        </label>
        <label className="block min-w-[260px] flex-1">
          <span className="mb-1 block text-[11px] uppercase tracking-wide text-itv-muted">Note to the customer (shown in their studio and emailed)</span>
          <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} className="w-full rounded-md border border-itv-border bg-itv-bg px-3 py-1.5" />
        </label>
        <Button size="sm" isLoading={busy} onClick={() => void save()}>Save and email</Button>
      </div>
    </div>
  );
}
