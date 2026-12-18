"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import useSWR from "swr";
import { Check } from "lucide-react";
import { apiPost, swrFetcher } from "@/lib/api";
import { money, type RateCard } from "@/lib/rateCard";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Modal } from "@/components/ui/Modal";
import { Spinner } from "@/components/ui/Spinner";

type Pkg = "show" | "channel" | "network" | "views";

const errText = (e: unknown) =>
  (e as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message ??
  "Something went wrong. Please try again.";

export default function AdvertisePage() {
  const { data: card } = useSWR<RateCard>("/api/billing/rate-card", swrFetcher);
  const [pkg, setPkg] = useState<Pkg | null>(null);
  const [views, setViews] = useState(25000);
  const [banner, setBanner] = useState<"paid" | "cancelled" | null>(null);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get("paid")) setBanner("paid");
    else if (q.get("cancelled")) setBanner("cancelled");
  }, []);

  if (!card) {
    return (
      <div className="grid min-h-[50vh] place-items-center">
        <Spinner />
      </div>
    );
  }
  const minViews = Math.ceil((card.views.minCents / card.views.cpmCents) * 1000);
  const viewsCents = Math.round((views / 1000) * card.views.cpmCents);

  return (
    <div className="bg-itv-bg px-5 py-12">
      <div className="mx-auto max-w-5xl">
        {banner === "paid" ? (
          <p className="mb-8 border border-itv-success px-4 py-3 text-[14px]">
            Thank you. Your payment went through, and our team will be in touch within one business day to get your spot on air.
          </p>
        ) : banner === "cancelled" ? (
          <p className="mb-8 border border-itv-border px-4 py-3 text-[14px] text-itv-muted">
            Checkout was cancelled, and nothing was charged.
          </p>
        ) : null}

        <p className="font-display text-[10px] font-extrabold uppercase tracking-[2px] text-itv-accent">Advertise</p>
        <h1 className="mt-2 font-display text-[30px] font-black leading-tight tracking-[-0.5px]">
          Put your business on Influence TV
        </h1>
        <p className="mt-3 max-w-2xl text-[15px] text-itv-muted">
          Reach viewers on Fire TV, Roku, phones and the web. Sponsor a show, a channel or the whole network for a flat
          monthly price, or buy ad views as you go.
        </p>
        <div className="mt-5 flex flex-wrap items-center gap-3 border border-itv-border bg-itv-surface px-5 py-4">
          <p className="flex-1 text-[14px]">
            <strong>Have a commercial ready?</strong> Upload it, pick where it runs and pay by card. From $20 per 1,000
            views, $100 to start.
          </p>
          <Link href="/advertiser" className="bg-itv-accent px-4 py-2 text-[12px] font-bold uppercase tracking-[1px] text-itv-on-accent">
            Run your ad
          </Link>
        </div>

        <h2 className="mb-4 mt-10 text-[18px] font-black">Monthly sponsorships</h2>
        <div className="grid gap-px bg-itv-border md:grid-cols-3">
          {card.sponsorships.map((s, i) => (
            <div
              key={s.id}
              className={
                i === 1
                  ? "flex flex-col border border-itv-border border-t-2 border-t-itv-accent bg-itv-surface px-6 py-7"
                  : "flex flex-col border border-itv-border bg-itv-bg px-6 py-7"
              }
            >
              <p className="font-display text-[10px] font-extrabold uppercase tracking-[2px] text-itv-faint">{s.name}</p>
              <p className="mt-3 flex items-baseline gap-1">
                <span className="font-mono text-[34px] font-black tabular-nums">{money(s.monthlyCents)}</span>
                <span className="text-[11px] text-itv-faint">/mo</span>
              </p>
              <ul className="mt-4 flex flex-1 flex-col gap-2 text-[13px] text-itv-muted">
                {s.features.map((f) => (
                  <li key={f} className="flex gap-2">
                    <Check size={15} className="mt-0.5 shrink-0 text-itv-success" />
                    {f}
                  </li>
                ))}
              </ul>
              <Button className="mt-6 w-full" variant={i === 1 ? "primary" : "subtle"} onClick={() => setPkg(s.id)}>
                Sponsor
              </Button>
            </div>
          ))}
        </div>
        <p className="mt-3 text-[12px] text-itv-faint">Billed monthly. Cancel any time from your billing page.</p>

        <h2 className="mb-4 mt-12 text-[18px] font-black">Pay per view</h2>
        <div className="grid gap-6 border border-itv-border bg-itv-surface p-6 md:grid-cols-[1fr_auto] md:items-end">
          <div>
            <p className="text-[14px] text-itv-muted">
              {money(card.views.cpmCents)} per 1,000 views, with a {money(card.views.minCents)} minimum. Your spot airs
              in breaks across the network until your views are used.
            </p>
            <label className="mt-5 block text-[12px] font-bold" htmlFor="views">
              Views: {views.toLocaleString("en-US")}
            </label>
            <input
              id="views"
              type="range"
              min={minViews}
              max={500000}
              step={2500}
              value={views}
              onChange={(e) => setViews(Number(e.target.value))}
              className="mt-2 w-full accent-[var(--itv-accent)]"
            />
          </div>
          <div className="md:text-right">
            <p className="font-mono text-[30px] font-black tabular-nums">{money(viewsCents)}</p>
            <Button className="mt-3" onClick={() => setPkg("views")}>
              Buy views
            </Button>
          </div>
        </div>

        <div className="mt-12 grid gap-px bg-itv-border md:grid-cols-2">
          <div className="bg-itv-bg p-6">
            <h3 className="text-[16px] font-black">Have a show or channel?</h3>
            <p className="mt-2 text-[14px] text-itv-muted">
              Put your channel on the network, keep up to 50% of its ad money, and sell your own sponsors.
            </p>
            <Link href="/partners#channels" className="mt-4 inline-block text-[13px] font-bold text-itv-accent">
              See channel plans →
            </Link>
          </div>
          <div className="bg-itv-bg p-6">
            <h3 className="text-[16px] font-black">Want your own streaming apps?</h3>
            <p className="mt-2 text-[14px] text-itv-muted">
              Run your own website player or Fire TV, Roku and phone apps on the Influence TV back end.
            </p>
            <Link href="/partners#whitelabel" className="mt-4 inline-block text-[13px] font-bold text-itv-accent">
              See white-label plans →
            </Link>
          </div>
        </div>
      </div>

      <OrderModal card={card} pkg={pkg} views={views} onClose={() => setPkg(null)} />
    </div>
  );
}

function OrderModal({ card, pkg, views, onClose }: { card: RateCard; pkg: Pkg | null; views: number; onClose: () => void }) {
  const sponsor = card.sponsorships.find((s) => s.id === pkg);
  const [f, setF] = useState({ businessName: "", contactName: "", email: "", phone: "", channelId: "", showName: "", notes: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  const title = pkg === "views" ? `${views.toLocaleString("en-US")} ad views` : sponsor?.name ?? "";
  const price =
    pkg === "views"
      ? money(Math.round((views / 1000) * card.views.cpmCents))
      : sponsor
        ? `${money(sponsor.monthlyCents)}/mo`
        : "";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body: Record<string, unknown> = {
        package: pkg,
        businessName: f.businessName,
        email: f.email,
        ...(f.contactName ? { contactName: f.contactName } : {}),
        ...(f.phone ? { phone: f.phone } : {}),
        ...(f.notes ? { notes: f.notes } : {}),
      };
      if (pkg === "views") body.impressions = views;
      if (sponsor?.needsChannel) body.channelId = f.channelId;
      if (sponsor?.needsShow) body.showName = f.showName;
      const res = await apiPost<{ checkoutUrl: string }>("/api/billing/ad-orders", body);
      window.location.href = res.checkoutUrl;
    } catch (err) {
      setError(errText(err));
      setBusy(false);
    }
  }

  return (
    <Modal open={pkg !== null} onOpenChange={(o) => (o ? null : onClose())} title={`${title} · ${price}`}>
      <form onSubmit={submit} className="flex flex-col gap-3">
        <Input label="Business name" required value={f.businessName} onChange={set("businessName")} />
        <Input label="Your name" value={f.contactName} onChange={set("contactName")} />
        <Input label="Email" type="email" required value={f.email} onChange={set("email")} />
        <Input label="Phone" type="tel" value={f.phone} onChange={set("phone")} />
        {sponsor?.needsChannel ? (
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-itv-muted">Channel</span>
            <select
              required
              value={f.channelId}
              onChange={set("channelId")}
              className="w-full rounded-md border border-itv-border bg-itv-bg px-3 py-2 text-[14px]"
            >
              <option value="">Choose a channel</option>
              {card.channels.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {sponsor?.needsShow ? (
          <Input label="Show you want to sponsor" required value={f.showName} onChange={set("showName")} />
        ) : null}
        <label className="block">
          <span className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-itv-muted">Anything we should know (optional)</span>
          <textarea
            value={f.notes}
            onChange={set("notes")}
            rows={3}
            maxLength={2000}
            className="w-full rounded-md border border-itv-border bg-itv-bg px-3 py-2 text-[14px]"
          />
        </label>
        {error ? <p className="text-[13px] text-itv-live">{error}</p> : null}
        <Button type="submit" isLoading={busy} className="mt-2">
          Continue to payment
        </Button>
        <p className="text-[12px] text-itv-faint">
          You&rsquo;ll pay securely with Stripe. After you pay, we&rsquo;ll contact you to get your spot on air.
        </p>
      </form>
    </Modal>
  );
}
