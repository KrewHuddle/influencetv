"use client";
import { useState } from "react";
import useSWR from "swr";
import { api, swrFetcher } from "@/lib/api";
import { useToast } from "@/components/ui/Toast";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { apiError, fieldLabelClass, selectClass } from "@/components/channel-portal/shared";

interface Advertiser { id: string; name: string; contact_name: string | null; email: string; phone: string | null; channel_name: string | null }
interface Sponsorship {
  id: string; title: string; amount_cents: number; billing: "one_time" | "monthly"; start_date: string; end_date: string | null;
  is_active: boolean; channel_name: string | null; advertiser_name: string; has_spot: boolean; auto_billed?: boolean; invoices_sent: number; last_month_invoiced: string | null;
}
interface Campaign {
  id: string; advertiser_name: string | null; advertiser_id: string | null; cpm_cents: number; budget_cents: number | null;
  is_active: boolean; impressions_served: number; impressions_billed: number; channel_name: string | null;
  video_title: string | null; unbilled_cents: string | number;
}
interface Invoice {
  id: string; kind: string; description: string; amount_cents: number; status: "sent" | "paid" | "void" | "refunded";
  hosted_url: string | null; due_date: string | null; sent_at: string; paid_at: string | null;
  shares_paid_out_at: string | null; advertiser_name: string;
  channel_shares: { channelId: string; percent: number; cents: number }[];
}
interface InvoiceDraft {
  id: string; kind: "sponsorship" | "campaign"; ref_id: string; month: string; note: string | null;
  advertiser_name: string; advertiser_email: string; title: string; amount_cents: number;
}
interface ChannelPlan {
  id: string; name: string; is_paying: boolean; ad_share_percent: number | null; share_percent: number;
  earned: number; unpaid: number; pending: number;
}
interface Overview {
  staff: boolean; stripeConnected: boolean; advertisers: Advertiser[]; sponsorships: Sponsorship[];
  campaigns: Campaign[]; invoices: Invoice[]; invoiceDrafts: InvoiceDraft[]; channels: ChannelPlan[];
}
interface Video { id: string; title: string }

const money = (c?: number | string | null) =>
  `$${(Number(c ?? 0) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const shortDate = (s?: string | null) =>
  s ? new Date(s.length === 10 ? `${s}T12:00:00` : s).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" }) : "";
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
const VIEWS = ["Sponsorships", "Pay-per-view ads", "Advertisers", "Invoices", "Channel shares"] as const;
type View = (typeof VIEWS)[number];
const card = "border border-itv-border bg-itv-surface p-4";
const th = "px-3 py-2 text-left text-[11px] font-bold uppercase tracking-wide text-itv-muted";
const td = "px-3 py-2.5 align-top text-[13px]";

/**
 * Ad sales for the whole network (no `channelId`, staff only) or for one
 * channel's team (`channelId`).
 */
export function AdSales({ channelId }: { channelId?: string }) {
  const { toast } = useToast();
  const q = channelId ? `?channelId=${channelId}` : "";
  const { data, mutate, error } = useSWR<Overview>(`/api/adsales/overview${q}`, swrFetcher, { shouldRetryOnError: false });
  const { data: vids } = useSWR<{ items: Video[] }>(
    channelId ? `/api/portal/channels/${channelId}/library?status=ready&limit=100` : "/api/browse?sort=new&limit=100&ads=include",
    swrFetcher,
    { shouldRetryOnError: false }
  );
  const videos = vids?.items ?? [];
  const [view, setView] = useState<View>("Sponsorships");
  const [busy, setBusy] = useState<string | null>(null);

  const run = async (key: string, fn: () => Promise<string>, fail: string) => {
    setBusy(key);
    try {
      toast({ title: await fn() });
      void mutate();
      return true;
    } catch (err) {
      toast({ title: fail, description: apiError(err, "Try again"), variant: "error" });
      return false;
    } finally {
      setBusy(null);
    }
  };

  // ── forms ──
  const [adv, setAdv] = useState({ name: "", contactName: "", email: "", phone: "" });
  const [sp, setSp] = useState({ advertiserId: "", title: "", amount: "", billing: "one_time", startDate: today(), endDate: "", videoId: "" });
  const [cp, setCp] = useState({ advertiserId: "", videoId: "", cpm: "20", budget: "", startDate: "", endDate: "" });

  if (error) return <p className="text-sm text-itv-muted">Couldn&rsquo;t load ad sales. Refresh to try again.</p>;
  if (!data) return <p className="text-sm text-itv-muted">Loading ad sales…</p>;
  const views = VIEWS.filter((v) => v !== "Channel shares" || data.staff || channelId);
  const noAdvertisers = data.advertisers.length === 0;
  const mine = channelId ? data.channels[0] : null;
  const AdvertiserPick = ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
    <label className="block">
      <span className={fieldLabelClass}>Advertiser</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} required className={`w-full ${selectClass}`}>
        <option value="">Choose…</option>
        {data.advertisers.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>
    </label>
  );
  const VideoPick = ({ value, onChange, optional }: { value: string; onChange: (v: string) => void; optional?: boolean }) => (
    <label className="block">
      <span className={fieldLabelClass}>{optional ? "Sponsor’s spot to air (optional)" : "Ad video"}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} required={!optional} className={`w-full ${selectClass}`}>
        <option value="">{optional ? "No spot, billing only" : "Choose…"}</option>
        {videos.map((v) => <option key={v.id} value={v.id}>{v.title}</option>)}
      </select>
    </label>
  );

  return (
    <div>
      {!data.stripeConnected ? (
        <p className="mb-5 border border-itv-gold-border bg-itv-gold-dim px-4 py-3 text-[13px]">
          Stripe isn&rsquo;t connected on this server yet. You can set everything up here, but invoices can&rsquo;t be sent until it is.
        </p>
      ) : null}
      {mine ? (
        <p className="mb-5 text-[13px] text-itv-muted">
          Your channel keeps <strong className="text-itv-text">{mine.share_percent}%</strong> of ad and sponsorship money earned on it.
          Earned so far: <strong className="text-itv-text">{money(mine.earned)}</strong>
          {mine.unpaid ? <> · owed to you: <strong className="text-itv-text">{money(mine.unpaid)}</strong></> : null}
          {mine.pending ? <> · waiting on advertisers to pay: {money(mine.pending)}</> : null}
        </p>
      ) : null}

      <div className="mb-6 flex flex-wrap gap-1" role="tablist">
        {views.map((v) => (
          <button
            key={v}
            role="tab"
            aria-selected={view === v}
            onClick={() => setView(v)}
            className={`px-3 py-2 text-[13px] font-bold ${view === v ? "bg-itv-accent text-itv-on-accent" : "bg-itv-surface2 text-itv-muted hover:text-itv-text"}`}
          >
            {v}
          </button>
        ))}
      </div>

      {noAdvertisers && view !== "Advertisers" && view !== "Channel shares" && view !== "Invoices" ? (
        <p className={`${card} mb-6 text-[13px]`}>
          Start by adding an advertiser, with the email their invoices should go to.{" "}
          <button className="font-bold text-itv-cyan underline" onClick={() => setView("Advertisers")}>Add an advertiser</button>
        </p>
      ) : null}

      {view === "Advertisers" && (
        <div className="grid gap-5 lg:grid-cols-[1fr_340px]">
          <Table head={["Advertiser", "Contact", "Invoices go to"]} empty="No advertisers yet.">
            {data.advertisers.map((a) => (
              <tr key={a.id} className="border-t border-itv-border">
                <td className={td}><span className="font-semibold">{a.name}</span>{!channelId && a.channel_name ? <span className="block text-[11px] text-itv-muted">via {a.channel_name}</span> : null}</td>
                <td className={td}>{a.contact_name ?? "—"}{a.phone ? <span className="block text-[11px] text-itv-muted">{a.phone}</span> : null}</td>
                <td className={td}>{a.email}</td>
              </tr>
            ))}
          </Table>
          <form
            className={`${card} space-y-3`}
            onSubmit={async (e) => {
              e.preventDefault();
              if (await run("adv", async () => { await api.post("/api/adsales/advertisers", { ...adv, channelId }); return "Advertiser added"; }, "Couldn’t add the advertiser")) {
                setAdv({ name: "", contactName: "", email: "", phone: "" });
              }
            }}
          >
            <h2 className="text-[13px] font-extrabold">Add an advertiser</h2>
            <Input label="Business name" value={adv.name} onChange={(e) => setAdv({ ...adv, name: e.target.value })} required />
            <Input label="Billing email" type="email" value={adv.email} onChange={(e) => setAdv({ ...adv, email: e.target.value })} required />
            <Input label="Contact person (optional)" value={adv.contactName} onChange={(e) => setAdv({ ...adv, contactName: e.target.value })} />
            <Input label="Phone (optional)" value={adv.phone} onChange={(e) => setAdv({ ...adv, phone: e.target.value })} />
            <Button type="submit" disabled={busy === "adv"}>{busy === "adv" ? "Adding…" : "Add advertiser"}</Button>
          </form>
        </div>
      )}

      {view === "Sponsorships" && (
        <div className="grid gap-5 lg:grid-cols-[1fr_340px]">
          <Table head={["Sponsorship", "Price", "Runs", ""]} empty="No sponsorships yet.">
            {data.sponsorships.map((s) => {
              const monthly = s.billing === "monthly";
              const month = new Date().toISOString().slice(0, 7);
              const done = monthly ? (s.last_month_invoiced ?? "") >= month : s.invoices_sent > 0;
              return (
                <tr key={s.id} className={`border-t border-itv-border ${s.is_active ? "" : "opacity-50"}`}>
                  <td className={td}>
                    <span className="font-semibold">{s.title}</span>
                    <span className="block text-[11px] text-itv-muted">
                      {s.advertiser_name}{!channelId ? ` · ${s.channel_name ?? "Whole network"}` : ""}{s.has_spot ? " · spot airs in ad breaks" : ""}
                    </span>
                  </td>
                  <td className={td}>{money(s.amount_cents)}<span className="block text-[11px] text-itv-muted">{monthly ? "per month" : "one time"}</span></td>
                  <td className={td}>{shortDate(s.start_date)}{s.end_date ? ` – ${shortDate(s.end_date)}` : " onward"}</td>
                  <td className={`${td} whitespace-nowrap text-right`}>
                    {s.is_active && s.auto_billed ? (
                      <span className="text-itv-muted" title="Bought on the Advertise page. Stripe charges it monthly; to stop it, cancel the subscription in Stripe.">
                        Pays monthly by card
                      </span>
                    ) : s.is_active ? (
                      <>
                        <button
                          disabled={busy === s.id || done}
                          onClick={() => run(s.id, async () => {
                            const r = await api.post(`/api/adsales/sponsorships/${s.id}/invoice`, monthly ? { month } : {});
                            return `Invoice emailed to ${r.data?.data?.sentTo ?? "the advertiser"}`;
                          }, "Couldn’t send the invoice")}
                          className="font-bold text-itv-cyan disabled:text-itv-faint"
                        >
                          {busy === s.id ? "Sending…" : done ? (monthly ? "Invoiced this month" : "Invoiced") : monthly ? "Invoice this month" : "Send invoice"}
                        </button>
                        <button
                          onClick={() => run(`end${s.id}`, async () => { await api.patch(`/api/adsales/sponsorships/${s.id}`, { isActive: false }); return "Sponsorship ended"; }, "Couldn’t end it")}
                          className="ml-4 text-itv-muted hover:text-itv-text"
                        >
                          End
                        </button>
                      </>
                    ) : (
                      <>
                        <span className="text-itv-muted">Off</span>
                        {s.auto_billed ? null : (
                          <button
                            onClick={() => run(`on${s.id}`, async () => { await api.patch(`/api/adsales/sponsorships/${s.id}`, { isActive: true }); return "Sponsorship turned on"; }, "Couldn’t turn it on")}
                            className="ml-4 font-bold text-itv-cyan"
                          >
                            Turn on
                          </button>
                        )}
                      </>
                    )}
                  </td>
                </tr>
              );
            })}
          </Table>
          <form
            className={`${card} space-y-3`}
            onSubmit={async (e) => {
              e.preventDefault();
              if (await run("sp", async () => {
                await api.post("/api/adsales/sponsorships", {
                  advertiserId: sp.advertiserId, title: sp.title, amountCents: Math.round(Number(sp.amount) * 100), billing: sp.billing,
                  startDate: sp.startDate, endDate: sp.endDate || undefined, videoId: sp.videoId || undefined, channelId,
                });
                return "Sponsorship added";
              }, "Couldn’t add the sponsorship")) setSp({ ...sp, title: "", amount: "", videoId: "" });
            }}
          >
            <h2 className="text-[13px] font-extrabold">New sponsorship</h2>
            <p className="text-[12px] text-itv-muted">A fixed price, one time or every month{channelId ? "" : ", for the whole network"}.</p>
            <AdvertiserPick value={sp.advertiserId} onChange={(v) => setSp({ ...sp, advertiserId: v })} />
            <Input label="What they sponsor" placeholder="Good Morning Dreamers, presented by…" value={sp.title} onChange={(e) => setSp({ ...sp, title: e.target.value })} required />
            <div className="grid grid-cols-2 gap-3">
              <Input label="Price (USD)" type="number" min="1" step="0.01" value={sp.amount} onChange={(e) => setSp({ ...sp, amount: e.target.value })} required />
              <label className="block">
                <span className={fieldLabelClass}>Billed</span>
                <select value={sp.billing} onChange={(e) => setSp({ ...sp, billing: e.target.value })} className={`w-full ${selectClass}`}>
                  <option value="one_time">One time</option>
                  <option value="monthly">Every month</option>
                </select>
              </label>
              <Input label="Starts" type="date" value={sp.startDate} onChange={(e) => setSp({ ...sp, startDate: e.target.value })} required />
              <Input label="Ends (optional)" type="date" value={sp.endDate} onChange={(e) => setSp({ ...sp, endDate: e.target.value })} />
            </div>
            <VideoPick optional value={sp.videoId} onChange={(v) => setSp({ ...sp, videoId: v })} />
            <Button type="submit" disabled={busy === "sp" || noAdvertisers}>{busy === "sp" ? "Adding…" : "Add sponsorship"}</Button>
          </form>
        </div>
      )}

      {view === "Pay-per-view ads" && (
        <div className="grid gap-5 lg:grid-cols-[1fr_340px]">
          <Table head={["Campaign", "Rate", "Views", "Not yet billed", ""]} empty="No pay-per-view campaigns yet.">
            {data.campaigns.map((c) => (
              <tr key={c.id} className={`border-t border-itv-border ${c.is_active ? "" : "opacity-50"}`}>
                <td className={td}>
                  <span className="font-semibold">{c.advertiser_name ?? "No advertiser"}</span>
                  <span className="block text-[11px] text-itv-muted">{c.video_title ?? "No video"}{!channelId ? ` · ${c.channel_name ?? "All channels"}` : ""}</span>
                </td>
                <td className={td}>{money(c.cpm_cents)}<span className="block text-[11px] text-itv-muted">per 1,000 views</span></td>
                <td className={td}>{c.impressions_served.toLocaleString()}</td>
                <td className={td}>{money(c.unbilled_cents)}</td>
                <td className={`${td} whitespace-nowrap text-right`}>
                  <button
                    disabled={busy === c.id || Number(c.unbilled_cents) < 100 || !c.advertiser_id}
                    title={!c.advertiser_id ? "This older campaign has no advertiser on file" : Number(c.unbilled_cents) < 100 ? "Less than $1.00 to bill so far" : undefined}
                    onClick={() => run(c.id, async () => {
                      const r = await api.post(`/api/adsales/campaigns/${c.id}/invoice`, {});
                      return `Invoice emailed to ${r.data?.data?.sentTo ?? "the advertiser"}`;
                    }, "Couldn’t send the invoice")}
                    className="font-bold text-itv-cyan disabled:text-itv-faint"
                  >
                    {busy === c.id ? "Sending…" : "Invoice views so far"}
                  </button>
                  <button
                    onClick={() => run(`on${c.id}`, async () => {
                      await api.patch(`/api/adsales/campaigns/${c.id}`, { isActive: !c.is_active });
                      return c.is_active ? "Campaign paused" : "Campaign on. It airs in the next ad break.";
                    }, "Couldn’t change it")}
                    className={`ml-4 ${c.is_active ? "text-itv-muted hover:text-itv-text" : "font-bold text-itv-cyan"}`}
                  >
                    {c.is_active ? "Pause" : "Turn on"}
                  </button>
                </td>
              </tr>
            ))}
          </Table>
          <form
            className={`${card} space-y-3`}
            onSubmit={async (e) => {
              e.preventDefault();
              if (await run("cp", async () => {
                await api.post("/api/adsales/campaigns", {
                  advertiserId: cp.advertiserId, videoId: cp.videoId, cpmCents: Math.round(Number(cp.cpm) * 100),
                  budgetCents: cp.budget ? Math.round(Number(cp.budget) * 100) : undefined,
                  startDate: cp.startDate || undefined, endDate: cp.endDate || undefined, channelId,
                });
                return "Campaign added. It airs in the next ad break.";
              }, "Couldn’t add the campaign")) setCp({ ...cp, videoId: "", budget: "" });
            }}
          >
            <h2 className="text-[13px] font-extrabold">New pay-per-view campaign</h2>
            <p className="text-[12px] text-itv-muted">Airs in ad breaks{channelId ? " on this channel" : " on every channel"} and is billed by views.</p>
            <AdvertiserPick value={cp.advertiserId} onChange={(v) => setCp({ ...cp, advertiserId: v })} />
            <VideoPick value={cp.videoId} onChange={(v) => setCp({ ...cp, videoId: v })} />
            <div className="grid grid-cols-2 gap-3">
              <Input label="Rate per 1,000 views (USD)" type="number" min="1" step="0.01" value={cp.cpm} onChange={(e) => setCp({ ...cp, cpm: e.target.value })} required />
              <Input label="Budget cap (optional)" type="number" min="1" step="0.01" value={cp.budget} onChange={(e) => setCp({ ...cp, budget: e.target.value })} />
              <Input label="Starts (optional)" type="date" value={cp.startDate} onChange={(e) => setCp({ ...cp, startDate: e.target.value })} />
              <Input label="Ends (optional)" type="date" value={cp.endDate} onChange={(e) => setCp({ ...cp, endDate: e.target.value })} />
            </div>
            <Button type="submit" disabled={busy === "cp" || noAdvertisers}>{busy === "cp" ? "Adding…" : "Add campaign"}</Button>
          </form>
        </div>
      )}

      {view === "Invoices" && data.invoiceDrafts.length ? (
        <div className="mb-6">
          <h2 className="mb-2 text-[13px] font-extrabold">Ready for you to send</h2>
          <Table head={["Invoice", "Amount", "Goes to", ""]} empty="">
            {data.invoiceDrafts.map((d) => (
              <tr key={d.id} className="border-t border-itv-border">
                <td className={td}>
                  <span className="font-semibold">{d.advertiser_name}</span>
                  <span className="block text-[11px] text-itv-muted">{d.title}{d.month ? ` · ${d.month}` : ""}{d.note ? ` · ${d.note}` : ""}</span>
                </td>
                <td className={td}>{money(d.amount_cents)}</td>
                <td className={td}>{d.advertiser_email}</td>
                <td className={`${td} whitespace-nowrap text-right`}>
                  <button
                    disabled={busy === d.id}
                    onClick={() => run(d.id, async () => {
                      const r = await api.post(`/api/adsales/${d.kind}s/${d.ref_id}/invoice`, d.month ? { month: d.month } : {});
                      return `Invoice emailed to ${r.data?.data?.sentTo ?? "the advertiser"}`;
                    }, "Couldn’t send the invoice")}
                    className="font-bold text-itv-cyan disabled:text-itv-faint"
                  >
                    {busy === d.id ? "Sending…" : "Send"}
                  </button>
                  <button
                    onClick={() => run(`dis${d.id}`, async () => { await api.delete(`/api/adsales/invoice-drafts/${d.id}`); return "Removed. Nothing was sent."; }, "Couldn’t remove it")}
                    className="ml-4 text-itv-muted hover:text-itv-text"
                  >
                    Don&rsquo;t send
                  </button>
                </td>
              </tr>
            ))}
          </Table>
        </div>
      ) : null}

      {view === "Invoices" && (
        <Table head={["Invoice", "Amount", "Status", "Channel share", ""]} empty="No invoices sent yet.">
          {data.invoices.map((i) => {
            const share = i.channel_shares.filter((s) => !channelId || s.channelId === channelId).reduce((n, s) => n + s.cents, 0);
            return (
              <tr key={i.id} className="border-t border-itv-border">
                <td className={td}><span className="font-semibold">{i.advertiser_name}</span><span className="block text-[11px] text-itv-muted">{i.description} · sent {shortDate(i.sent_at)}</span></td>
                <td className={td}>{money(i.amount_cents)}</td>
                <td className={td}>
                  <span className={i.status === "paid" ? "font-bold text-emerald-400" : i.status === "void" || i.status === "refunded" ? "text-itv-muted" : "font-bold text-itv-gold"}>
                    {i.status === "paid" ? `Paid ${shortDate(i.paid_at)}` : i.status === "void" ? "Cancelled" : i.status === "refunded" ? "Refunded" : `Waiting · due ${shortDate(i.due_date)}`}
                  </span>
                </td>
                <td className={td}>
                  {share ? money(share) : "—"}
                  {share && i.status === "paid" ? <span className="block text-[11px] text-itv-muted">{i.shares_paid_out_at ? `paid out ${shortDate(i.shares_paid_out_at)}` : "not paid out yet"}</span> : null}
                </td>
                <td className={`${td} whitespace-nowrap text-right`}>
                  {i.hosted_url ? <a href={i.hosted_url} target="_blank" rel="noreferrer" className="font-bold text-itv-cyan">View</a> : null}
                  {data.staff && i.status === "paid" && share && !i.shares_paid_out_at ? (
                    <button
                      onClick={() => run(`po${i.id}`, async () => { await api.post(`/api/adsales/invoices/${i.id}/paid-out`, {}); return "Marked as paid out"; }, "Couldn’t mark it")}
                      className="ml-4 font-bold text-itv-cyan"
                    >
                      Mark share paid out
                    </button>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </Table>
      )}

      {view === "Channel shares" && (
        <>
          <p className="mb-4 text-[13px] text-itv-muted">
            A channel that pays to be on the platform keeps 50% of ad and sponsorship money earned on it; other channels keep 40%.
            {data.staff ? " You can also set a custom share for one channel." : ""}
          </p>
          <Table head={["Channel", "Plan", "Share", "Earned", "Owed now", "Waiting on advertisers"]} empty="No channels.">
            {data.channels.map((c) => (
              <tr key={c.id} className="border-t border-itv-border">
                <td className={`${td} font-semibold`}>{c.name}</td>
                <td className={td}>
                  {data.staff ? (
                    <select
                      value={c.is_paying ? "paying" : "free"}
                      onChange={(e) => run(`pl${c.id}`, async () => {
                        await api.patch(`/api/adsales/channels/${c.id}/plan`, { isPaying: e.target.value === "paying", adSharePercent: c.ad_share_percent });
                        return "Plan updated";
                      }, "Couldn’t update the plan")}
                      className={selectClass}
                      aria-label={`Plan for ${c.name}`}
                    >
                      <option value="free">Not paying</option>
                      <option value="paying">Paying</option>
                    </select>
                  ) : c.is_paying ? "Paying" : "Not paying"}
                </td>
                <td className={td}>
                  {c.share_percent}%
                  {data.staff ? (
                    <button
                      className="ml-3 text-[11px] text-itv-cyan underline"
                      onClick={() => {
                        const v = window.prompt(`Custom share for ${c.name} (0–100). Leave empty to use the plan default.`, c.ad_share_percent === null ? "" : String(c.ad_share_percent));
                        if (v === null) return;
                        void run(`sh${c.id}`, async () => {
                          await api.patch(`/api/adsales/channels/${c.id}/plan`, { adSharePercent: v.trim() === "" ? null : Number(v) });
                          return "Share updated";
                        }, "Couldn’t update the share");
                      }}
                    >
                      {c.ad_share_percent === null ? "set custom" : "custom · change"}
                    </button>
                  ) : null}
                </td>
                <td className={td}>{money(c.earned)}</td>
                <td className={`${td} ${c.unpaid ? "font-bold text-itv-gold" : ""}`}>{money(c.unpaid)}</td>
                <td className={td}>{money(c.pending)}</td>
              </tr>
            ))}
          </Table>
        </>
      )}
    </div>
  );
}

function Table({ head, empty, children }: { head: string[]; empty: string; children: React.ReactNode }) {
  const rows = Array.isArray(children) ? children.filter(Boolean).length : children ? 1 : 0;
  return (
    <div className="overflow-x-auto border border-itv-border">
      <table className="w-full min-w-[520px] border-collapse">
        <thead className="bg-itv-surface2"><tr>{head.map((h, i) => <th key={i} className={th}>{h}</th>)}</tr></thead>
        <tbody>{rows ? children : <tr><td colSpan={head.length} className="px-3 py-6 text-center text-[13px] text-itv-muted">{empty}</td></tr>}</tbody>
      </table>
    </div>
  );
}
