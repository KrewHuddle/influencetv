"use client";
import { useState } from "react";
import useSWR from "swr";
import { api, swrFetcher } from "@/lib/api";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { apiError, fieldLabelClass, selectClass } from "@/components/channel-portal/shared";

type Placement = "leaderboard" | "rectangle" | "billboard" | "sponsor_logo";
interface ImageAd {
  id: string; placement: Placement; image_url: string; mobile_image_url: string | null; click_url: string | null;
  alt_text: string; start_date: string | null; end_date: string | null; is_active: boolean; impressions: number; clicks: number;
  advertiser_name: string; channel_name: string | null; sponsorship_title: string | null;
}
interface Overview {
  advertisers: { id: string; name: string }[];
  sponsorships: { id: string; title: string; advertiser_name: string; is_active: boolean }[];
  channels: { id: string; name: string }[];
}

const SPOTS: Record<Placement, { name: string; size: string; where: string }> = {
  leaderboard: { name: "Leaderboard", size: "728 × 90 (phone version 320 × 50)", where: "Top of On Demand, channel and show pages" },
  rectangle: { name: "Rectangle", size: "300 × 250", where: "Under the video on watch pages, and between rows on On Demand" },
  billboard: { name: "Billboard", size: "970 × 250", where: "Home page, under the featured shows" },
  sponsor_logo: { name: "Sponsor logo", size: "600 × 200, transparent PNG", where: "“Presented by” on a channel's page and its show pages" },
};
const field = "w-full rounded-md border border-itv-border bg-itv-bg px-3 py-2 text-[14px]";
const day = (d: string | null) => (d ? new Date(`${d.slice(0, 10)}T12:00:00`).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" }) : "");

/** Network staff: the website's banners and sponsor logos. */
export function ImageAds() {
  const { toast } = useToast();
  const { data, mutate } = useSWR<{ ads: ImageAd[]; maxKb: number }>("/api/image-ads/admin", swrFetcher, { shouldRetryOnError: false });
  const { data: ov } = useSWR<Overview>("/api/adsales/overview", swrFetcher, { shouldRetryOnError: false });
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [f, setF] = useState({ advertiserId: "", placement: "leaderboard" as Placement, channelId: "", sponsorshipId: "", clickUrl: "", altText: "", startDate: "", endDate: "" });
  const [image, setImage] = useState<File | null>(null);
  const [mobile, setMobile] = useState<File | null>(null);

  const advName = ov?.advertisers.find((a) => a.id === f.advertiserId)?.name;
  const theirSponsorships = (ov?.sponsorships ?? []).filter((s) => s.advertiser_name === advName && s.is_active);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!image) return toast({ title: "Choose the ad image", variant: "error" });
    const fd = new FormData();
    Object.entries(f).forEach(([k, v]) => v && fd.append(k, v));
    fd.append("image", image);
    if (mobile && f.placement === "leaderboard") fd.append("mobileImage", mobile);
    setBusy("create");
    try {
      await api.post("/api/image-ads/admin", fd);
      toast({ title: "Ad added. It shows on the site now (or on its start date)." });
      setOpen(false);
      setImage(null);
      setMobile(null);
      setF({ ...f, clickUrl: "", altText: "", startDate: "", endDate: "" });
      void mutate();
    } catch (err) {
      toast({ title: apiError(err, "Couldn’t add the ad"), variant: "error" });
    }
    setBusy(null);
  };

  const patch = async (ad: ImageAd, body: Record<string, unknown>, done: string) => {
    setBusy(ad.id);
    try {
      await api.patch(`/api/image-ads/admin/${ad.id}`, body);
      toast({ title: done });
      void mutate();
    } catch (err) {
      toast({ title: apiError(err, "That didn’t work"), variant: "error" });
    }
    setBusy(null);
  };
  const remove = async (ad: ImageAd) => {
    if (!window.confirm(`Delete this ${SPOTS[ad.placement].name.toLowerCase()} for ${ad.advertiser_name}?`)) return;
    setBusy(ad.id);
    try {
      await api.delete(`/api/image-ads/admin/${ad.id}`);
      void mutate();
    } catch (err) {
      toast({ title: apiError(err, "Couldn’t delete it"), variant: "error" });
    }
    setBusy(null);
  };

  return (
    <section className="mt-10">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h2 className="text-[16px] font-black">Image ads on the website</h2>
        <Button size="sm" variant={open ? "ghost" : "primary"} onClick={() => setOpen(!open)}>{open ? "Cancel" : "Add an image ad"}</Button>
      </div>
      <p className="mb-4 max-w-3xl text-[13px] text-itv-muted">
        Banners in fixed spots on the website, and sponsor logos. Ask advertisers for double-size files (for example 1456 × 180
        for a leaderboard) so they stay sharp, up to {data?.maxKb ?? 300} KB. Never shown on Transit TV or in the TV apps.
      </p>

      {open ? (
        <form onSubmit={create} className="mb-6 grid max-w-3xl gap-3 border border-itv-border bg-itv-surface p-5 md:grid-cols-2">
          <label className="block">
            <span className={fieldLabelClass}>Advertiser</span>
            <select className={selectClass} value={f.advertiserId} onChange={(e) => setF({ ...f, advertiserId: e.target.value, sponsorshipId: "" })} required>
              <option value="">Pick one…</option>
              {(ov?.advertisers ?? []).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
          <label className="block">
            <span className={fieldLabelClass}>Spot</span>
            <select className={selectClass} value={f.placement} onChange={(e) => setF({ ...f, placement: e.target.value as Placement })}>
              {(Object.keys(SPOTS) as Placement[]).map((p) => <option key={p} value={p}>{SPOTS[p].name} · {SPOTS[p].size}</option>)}
            </select>
          </label>
          <p className="text-[12px] text-itv-muted md:col-span-2">Shows: {SPOTS[f.placement].where}.</p>
          <label className="block">
            <span className={fieldLabelClass}>Where</span>
            <select className={selectClass} value={f.channelId} onChange={(e) => setF({ ...f, channelId: e.target.value })}>
              <option value="">Across the network</option>
              {(ov?.channels ?? []).map((c) => <option key={c.id} value={c.id}>Only on {c.name}</option>)}
            </select>
          </label>
          <label className="block">
            <span className={fieldLabelClass}>Part of a sponsorship (optional)</span>
            <select className={selectClass} value={f.sponsorshipId} onChange={(e) => setF({ ...f, sponsorshipId: e.target.value })} disabled={!theirSponsorships.length}>
              <option value="">{theirSponsorships.length ? "No, on its own" : "This advertiser has no active sponsorship"}</option>
              {theirSponsorships.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
            </select>
          </label>
          <label className="block md:col-span-2">
            <span className={fieldLabelClass}>Image ({SPOTS[f.placement].size})</span>
            <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => setImage(e.target.files?.[0] ?? null)} className="text-[13px]" required />
          </label>
          {f.placement === "leaderboard" ? (
            <label className="block md:col-span-2">
              <span className={fieldLabelClass}>Phone version, 320 × 50 (recommended)</span>
              <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => setMobile(e.target.files?.[0] ?? null)} className="text-[13px]" />
            </label>
          ) : null}
          <label className="block md:col-span-2">
            <span className={fieldLabelClass}>Link{f.placement === "sponsor_logo" ? " (optional)" : ""}</span>
            <input className={field} value={f.clickUrl} onChange={(e) => setF({ ...f, clickUrl: e.target.value })} placeholder="https://advertiser.com/offer" required={f.placement !== "sponsor_logo"} />
          </label>
          <label className="block md:col-span-2">
            <span className={fieldLabelClass}>Describe the image (for screen readers)</span>
            <input className={field} value={f.altText} onChange={(e) => setF({ ...f, altText: e.target.value })} placeholder="Acme Plumbing: 20% off this month" minLength={2} maxLength={200} required />
          </label>
          <label className="block"><span className={fieldLabelClass}>Starts (optional)</span><input type="date" className={field} value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value })} /></label>
          <label className="block"><span className={fieldLabelClass}>Ends (optional)</span><input type="date" className={field} value={f.endDate} onChange={(e) => setF({ ...f, endDate: e.target.value })} /></label>
          <div className="md:col-span-2">
            <Button type="submit" isLoading={busy === "create"} disabled={!ov?.advertisers.length}>Add image ad</Button>
            {!ov?.advertisers.length ? <span className="ml-3 text-[12px] text-itv-muted">Add the advertiser first (below, under Advertisers).</span> : null}
          </div>
        </form>
      ) : null}

      {!data ? null : data.ads.length === 0 ? (
        <p className="text-[13px] text-itv-faint">No image ads yet.</p>
      ) : (
        <div className="divide-y divide-itv-border border border-itv-border">
          {data.ads.map((ad) => (
            <div key={ad.id} className="flex flex-wrap items-center gap-4 bg-itv-surface p-3 text-[13px]">
              <div className="grid h-14 w-28 shrink-0 place-items-center overflow-hidden bg-itv-bg">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={ad.image_url} alt="" className="max-h-full max-w-full object-contain" />
              </div>
              <div className="min-w-[200px] flex-1">
                <p className="font-bold">{ad.advertiser_name} · {SPOTS[ad.placement].name}</p>
                <p className="text-[12px] text-itv-muted">
                  {ad.channel_name ? `Only on ${ad.channel_name}` : "Across the network"}
                  {ad.sponsorship_title ? ` · part of “${ad.sponsorship_title}”` : ""}
                  {ad.start_date || ad.end_date ? ` · ${day(ad.start_date) || "now"} to ${day(ad.end_date) || "no end"}` : ""}
                </p>
              </div>
              <span className="text-[12px] text-itv-muted">
                {ad.impressions.toLocaleString()} views · {ad.clicks.toLocaleString()} clicks
                {ad.impressions ? ` (${((ad.clicks / ad.impressions) * 100).toFixed(1)}%)` : ""}
              </span>
              <Badge tone={ad.is_active ? "success" : "neutral"}>{ad.is_active ? "Running" : "Paused"}</Badge>
              <Button size="sm" variant="ghost" isLoading={busy === ad.id} onClick={() => void patch(ad, { isActive: !ad.is_active }, ad.is_active ? "Paused" : "Running again")}>
                {ad.is_active ? "Pause" : "Resume"}
              </Button>
              <Button size="sm" variant="ghost" disabled={busy === ad.id} onClick={() => void remove(ad)}>Delete</Button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
