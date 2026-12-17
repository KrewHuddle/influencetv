"use client";
import { useEffect, useRef, useState } from "react";
import Hls from "hls.js";
import useSWR from "swr";
import { api, swrFetcher } from "@/lib/api";
import { useToast } from "@/components/ui/Toast";

interface Row {
  id: string;
  name: string | null;
  review_status: string;
  review_note: string | null;
  is_active: boolean;
  cpm_cents: number;
  paid_cents: number;
  refunded_cents: number;
  impressions_served: number;
  impressions_target: number;
  target: "network" | "channel" | "show";
  channel_name: string | null;
  show_title: string | null;
  advertiser_name: string;
  advertiser_email: string;
  advertiser_phone: string | null;
  video_title: string | null;
  hls_url: string | null;
  duration_seconds: number | null;
  created_at: string;
}

const TABS = ["pending", "approved", "rejected", "awaiting_payment", "all"] as const;
const money = (c: number) => `$${(c / 100).toFixed(2)}`;
const errMsg = (e: unknown) =>
  (e as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message ?? "That didn't work";

function Preview({ src }: { src: string | null }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = ref.current;
    if (!v || !src) return;
    if (v.canPlayType("application/vnd.apple.mpegurl")) {
      v.src = src;
      return;
    }
    if (!Hls.isSupported()) return;
    const h = new Hls();
    h.loadSource(src);
    h.attachMedia(v);
    return () => h.destroy();
  }, [src]);
  if (!src) return <div className="flex h-36 w-64 items-center justify-center bg-itv-surface2 text-xs text-itv-muted">Still processing</div>;
  return <video ref={ref} controls className="h-36 w-64 bg-black" />;
}

export default function AdReviewPage() {
  const { toast } = useToast();
  const [tab, setTab] = useState<(typeof TABS)[number]>("pending");
  const { data, mutate } = useSWR<{ campaigns: Row[] }>(`/api/advertisers/admin/campaigns?status=${tab}`, swrFetcher, {
    shouldRetryOnError: false,
  });

  const act = async (r: Row, action: "approve" | "reject" | "refund-unspent") => {
    let body: unknown = {};
    if (action === "reject") {
      const note = window.prompt("Why it can't run (sent to the advertiser). They get a full refund.", "");
      if (!note || note.trim().length < 3) return;
      body = { note };
    }
    if (action === "refund-unspent" && !window.confirm(`Stop "${r.name}" and refund what it hasn't spent?`)) return;
    try {
      const res = await api.post(`/api/advertisers/admin/campaigns/${r.id}/${action}`, body);
      const refunded = (res.data as { data?: { refundedCents?: number } }).data?.refundedCents;
      toast({ title: action === "approve" ? "Approved, now running" : refunded ? `Refunded ${money(refunded)}` : "Done" });
      void mutate();
    } catch (e) {
      toast({ title: errMsg(e), variant: "error" });
    }
  };

  const btn = "px-3 py-1 text-[11px] font-bold uppercase tracking-[1px]";
  const rows = data?.campaigns ?? [];

  return (
    <div className="px-6 py-6">
      <h1 className="mb-1 text-[22px] font-black">Ad Review</h1>
      <p className="mb-4 text-sm text-itv-muted">
        Commercials advertisers paid for themselves. Watch each one and check it against the Content Standards before it airs.
      </p>
      <div className="mb-4 flex flex-wrap gap-2">
        {TABS.map((t) => (
          <button key={t} onClick={() => setTab(t)} className={`${btn} ${tab === t ? "bg-itv-accent text-itv-on-accent" : "bg-itv-surface2 text-itv-muted"}`}>
            {t.replace("_", " ")}
          </button>
        ))}
      </div>
      {rows.length === 0 && <p className="text-sm text-itv-muted">Nothing here.</p>}
      <div className="space-y-4">
        {rows.map((r) => (
          <div key={r.id} className="flex flex-wrap gap-4 border border-itv-border bg-itv-surface p-4 text-sm">
            <Preview src={r.hls_url} />
            <div className="min-w-[240px] flex-1 space-y-1">
              <p className="font-bold">{r.name ?? r.video_title}</p>
              <p>{r.advertiser_name} · {r.advertiser_email}{r.advertiser_phone ? ` · ${r.advertiser_phone}` : ""}</p>
              <p className="text-itv-muted">
                {r.target === "network" ? "Whole network" : r.target === "channel" ? `Channel: ${r.channel_name}` : `Show: ${r.show_title}`}
                {" · "}{money(r.cpm_cents)}/1,000 · paid {money(r.paid_cents - r.refunded_cents)}
                {r.duration_seconds ? ` · ${Math.round(r.duration_seconds)}s` : ""}
              </p>
              <p className="text-itv-muted">
                {r.impressions_served.toLocaleString()} of {r.impressions_target.toLocaleString()} views · {r.review_status.replace("_", " ")}
                {r.review_status === "approved" && !r.is_active ? " (paused)" : ""}
              </p>
              {r.review_note && <p className="text-itv-muted">Note: {r.review_note}</p>}
              <div className="flex flex-wrap gap-2 pt-2">
                {r.review_status === "pending" && (
                  <button className={`${btn} bg-itv-accent text-itv-on-accent`} onClick={() => act(r, "approve")}>Approve</button>
                )}
                {(r.review_status === "pending" || r.review_status === "approved") && (
                  <button className={`${btn} bg-itv-surface2`} onClick={() => act(r, "reject")}>Reject &amp; refund</button>
                )}
                {r.review_status === "approved" && (
                  <button className={`${btn} bg-itv-surface2`} onClick={() => act(r, "refund-unspent")}>Stop &amp; refund rest</button>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
