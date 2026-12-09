"use client";
import useSWR from "swr";
import { api, swrFetcher } from "@/lib/api";
import { money } from "@/lib/rateCard";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";

interface Order {
  id: string;
  package: "show" | "channel" | "network" | "views";
  show_name: string | null;
  impressions: number | null;
  amount_cents: number;
  business_name: string;
  contact_name: string | null;
  email: string;
  phone: string | null;
  notes: string | null;
  status: "pending" | "paid" | "cancelled" | "set_up";
  paid_at: string | null;
  created_at: string;
  channel_name: string | null;
}

interface PartnerRequest {
  id: string;
  tier: "channel" | "embed" | "apps";
  name: string;
  email: string;
  organization: string | null;
  website: string | null;
  message: string | null;
  status: "new" | "contacted" | "closed";
  created_at: string;
}

const PKG: Record<Order["package"], string> = {
  show: "Show sponsor",
  channel: "Channel sponsor",
  network: "Network sponsor",
  views: "Ad views",
};
const TIER: Record<PartnerRequest["tier"], string> = { channel: "Channel", embed: "Embed", apps: "Branded apps" };
const day = (d: string) => new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric" });

export function AdOrders() {
  const { data: orders, mutate } = useSWR<Order[]>("/api/billing/admin/ad-orders", swrFetcher);
  const { data: requests, mutate: mutateReq } = useSWR<PartnerRequest[]>(
    "/api/billing/admin/whitelabel-requests",
    swrFetcher
  );

  const markSetUp = async (id: string) => {
    await api.patch(`/api/billing/admin/ad-orders/${id}`, { status: "set_up" });
    void mutate();
  };
  const setReq = async (id: string, status: PartnerRequest["status"]) => {
    await api.patch(`/api/billing/admin/whitelabel-requests/${id}`, { status });
    void mutateReq();
  };

  const live = (orders ?? []).filter((o) => o.status !== "pending");

  return (
    <div className="mb-10 grid gap-8">
      <section>
        <h2 className="mb-1 text-[16px] font-black">Orders from the Advertise page</h2>
        <p className="mb-3 text-[12px] text-itv-muted">
          Paid orders need their spot set up. Sponsorships are already created; attach the sponsor&rsquo;s spot below.
          Ad-view orders are prepaid: make a campaign for the views bought, and don&rsquo;t send an invoice for it.
        </p>
        {live.length === 0 ? (
          <p className="text-[13px] text-itv-faint">No paid orders yet.</p>
        ) : (
          <div className="divide-y divide-itv-border border border-itv-border">
            {live.map((o) => (
              <div key={o.id} className="flex flex-wrap items-start gap-3 bg-itv-surface p-4">
                <div className="min-w-[220px] flex-1">
                  <p className="text-[14px] font-bold">
                    {o.business_name}{" "}
                    <span className="font-normal text-itv-muted">
                      · {PKG[o.package]}
                      {o.channel_name ? ` · ${o.channel_name}` : ""}
                      {o.show_name ? ` · ${o.show_name}` : ""}
                      {o.impressions ? ` · ${o.impressions.toLocaleString("en-US")} views` : ""}
                    </span>
                  </p>
                  <p className="mt-1 text-[12px] text-itv-muted">
                    {[o.contact_name, o.email, o.phone].filter(Boolean).join(" · ")}
                  </p>
                  {o.notes ? <p className="mt-1 text-[12px] text-itv-faint">“{o.notes}”</p> : null}
                </div>
                <div className="text-right">
                  <p className="font-mono text-[15px] font-black">
                    {money(o.amount_cents)}
                    {o.package === "views" ? "" : "/mo"}
                  </p>
                  <p className="text-[11px] text-itv-faint">paid {o.paid_at ? day(o.paid_at) : "—"}</p>
                </div>
                {o.status === "paid" ? (
                  <Button size="sm" variant="subtle" onClick={() => void markSetUp(o.id)}>
                    Mark spot set up
                  </Button>
                ) : (
                  <Badge tone="neutral">{o.status === "set_up" ? "Set up" : o.status}</Badge>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      <section>
        <h2 className="mb-3 text-[16px] font-black">Partner requests</h2>
        {(requests ?? []).length === 0 ? (
          <p className="text-[13px] text-itv-faint">No requests yet.</p>
        ) : (
          <div className="divide-y divide-itv-border border border-itv-border">
            {requests!.map((r) => (
              <div key={r.id} className="flex flex-wrap items-start gap-3 bg-itv-surface p-4">
                <div className="min-w-[220px] flex-1">
                  <p className="text-[14px] font-bold">
                    {r.name} <span className="font-normal text-itv-muted">· {TIER[r.tier]}</span>
                  </p>
                  <p className="mt-1 text-[12px] text-itv-muted">
                    {[r.organization, r.email, r.website].filter(Boolean).join(" · ")} · {day(r.created_at)}
                  </p>
                  {r.message ? <p className="mt-1 text-[12px] text-itv-faint">“{r.message}”</p> : null}
                </div>
                <select
                  value={r.status}
                  onChange={(e) => void setReq(r.id, e.target.value as PartnerRequest["status"])}
                  className="rounded-md border border-itv-border bg-itv-bg px-2 py-1 text-[12px]"
                >
                  <option value="new">New</option>
                  <option value="contacted">Contacted</option>
                  <option value="closed">Closed</option>
                </select>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
