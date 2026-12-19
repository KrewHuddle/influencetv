"use client";
import { useState } from "react";
import useSWR from "swr";
import { api, swrFetcher } from "@/lib/api";
import { useToast } from "@/components/ui/Toast";

interface Applicant {
  id: string;
  email: string;
  display_name: string | null;
  business_name: string | null;
  about: string | null;
  applied_at: string | null;
  review_note: string | null;
  payouts_started: boolean;
  payouts_ready?: boolean;
  products: number;
}

const TABS = ["pending", "approved", "rejected", "suspended"] as const;

export default function AdminSellersPage() {
  const { toast } = useToast();
  const [tab, setTab] = useState<(typeof TABS)[number]>("pending");
  const { data, mutate } = useSWR<{ items: Applicant[] }>(`/api/sellers/applications?status=${tab}`, swrFetcher, {
    shouldRetryOnError: false,
  });

  const act = async (id: string, action: "approve" | "reject" | "suspend") => {
    const note = action === "approve" ? "" : window.prompt("Note to include in the email (optional)", "") ?? null;
    if (note === null) return;
    try {
      await api.post(`/api/sellers/${id}/${action}`, note ? { note } : {});
      toast({ title: `Seller ${action === "approve" ? "approved" : action === "reject" ? "rejected" : "suspended"}` });
      void mutate();
    } catch {
      toast({ title: "That didn't work", variant: "error" });
    }
  };

  const items = data?.items ?? [];
  const btn = "px-3 py-1 text-[11px] font-bold uppercase tracking-[1px]";

  return (
    <div className="px-6 py-6">
      <h1 className="mb-4 text-[22px] font-black">Sellers</h1>
      <div className="mb-4 flex gap-2">
        {TABS.map((t) => (
          <button key={t} onClick={() => setTab(t)} className={`${btn} ${tab === t ? "bg-itv-accent text-itv-on-accent" : "bg-itv-surface2 text-itv-muted"}`}>
            {t}
          </button>
        ))}
      </div>
      <div className="space-y-2">
        {items.map((s) => (
          <div key={s.id} className="flex flex-wrap items-start justify-between gap-3 border border-itv-border bg-itv-surface p-3">
            <div className="max-w-xl">
              <p className="text-sm font-bold">{s.business_name ?? s.display_name ?? s.email}</p>
              <p className="text-[11px] text-itv-faint">
                {s.email} · {s.applied_at ? new Date(s.applied_at).toLocaleDateString() : "—"} · payouts{" "}
                {s.payouts_ready ? "ready ✓" : s.payouts_started ? "started, not finished" : "not started"} · {s.products} live products
              </p>
              {s.about && <p className="mt-1 text-[13px] text-itv-muted">{s.about}</p>}
              {s.review_note && <p className="mt-1 text-[11px] text-itv-faint">Note: {s.review_note}</p>}
            </div>
            <div className="flex gap-2">
              {tab !== "approved" && (
                <button onClick={() => act(s.id, "approve")} className={`${btn} text-itv-on-accent`} style={{ background: "var(--itv-accent)" }}>
                  Approve
                </button>
              )}
              {tab === "pending" && (
                <button onClick={() => act(s.id, "reject")} className={`${btn} border border-itv-border hover:bg-itv-hover`}>Reject</button>
              )}
              {tab === "approved" && (
                <button onClick={() => act(s.id, "suspend")} className={`${btn} border border-itv-border hover:bg-itv-hover`}>Suspend</button>
              )}
            </div>
          </div>
        ))}
        {!items.length && <p className="text-sm text-itv-faint">No {tab} sellers.</p>}
      </div>
    </div>
  );
}
