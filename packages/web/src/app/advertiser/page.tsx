"use client";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import useSWR from "swr";
import { api, swrFetcher } from "@/lib/api";
import { uploadVideo } from "@/lib/videoUpload";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/components/ui/Toast";
import { Button } from "@/components/ui/Button";

type Target = "network" | "channel" | "show";

interface Pricing { cpmCents: Record<Target, number>; minCents: number; maxCents: number; maxSeconds: number }
interface Targets {
  channels: { id: string; name: string }[];
  shows: { id: string; title: string; channel_name: string }[];
}
interface Campaign {
  id: string;
  name: string | null;
  review_status: "awaiting_payment" | "pending" | "approved" | "rejected";
  review_note: string | null;
  is_active: boolean;
  cpm_cents: number;
  paid_cents: number;
  refunded_cents: number;
  impressions_served: number;
  impressions_target: number;
  target: Target;
  channel_name: string | null;
  show_title: string | null;
  video_title: string | null;
  thumbnail_url: string | null;
  spent_cents: number;
  views_7d: number;
}
interface Commercial { id: string; title: string; status: string; duration_seconds: number | null; thumbnail_url: string | null }
interface Me {
  advertiser: { id: string; name: string; email: string } | null;
  campaigns: Campaign[];
  commercials: Commercial[];
}

const errMsg = (e: unknown, fallback: string) =>
  (e as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message ?? fallback;
const money = (c: number) => `$${(c / 100).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
const num = (n: number) => n.toLocaleString("en-US");
const input = "mt-1 w-full rounded border border-itv-border bg-itv-bg px-3 py-2";

const STATUS: Record<Campaign["review_status"], string> = {
  awaiting_payment: "Not paid yet",
  pending: "Paid, waiting for review",
  approved: "Running",
  rejected: "Not approved",
};

export default function AdvertiserPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const { data: pricing } = useSWR<Pricing>("/api/advertisers/pricing", swrFetcher);
  const { data: targets } = useSWR<Targets>("/api/advertisers/targets", swrFetcher);
  const [processing, setProcessing] = useState(false);
  const { data, mutate } = useSWR<Me>(user ? "/api/advertisers/me" : null, swrFetcher, {
    refreshInterval: processing ? 8000 : 0,
  });

  useEffect(() => {
    setProcessing(Boolean(data?.commercials.some((c) => c.status === "uploading" || c.status === "processing")));
  }, [data]);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get("paid")) toast({ title: "Payment received", description: "We'll review your commercial and email you when it's live." });
    if (q.get("cancelled")) toast({ title: "Checkout cancelled", description: "Nothing was charged." });
  }, [toast]);

  if (!user) {
    return (
      <Shell>
        <Pitch pricing={pricing} />
        <div className="mt-6">
          <Link href="/login?next=/advertiser"><Button>Sign in or create an account</Button></Link>
        </div>
      </Shell>
    );
  }
  if (!data) return <Shell><p className="mt-6 text-sm text-itv-muted">Loading…</p></Shell>;
  if (!data.advertiser) return <Shell><Pitch pricing={pricing} /><Signup onDone={() => void mutate()} /></Shell>;

  return (
    <Shell>
      <h1 className="mt-1 font-display text-3xl">{data.advertiser.name}</h1>
      <p className="text-sm text-itv-muted">Advertiser account · {data.advertiser.email}</p>

      <Totals campaigns={data.campaigns} />

      <section className="mt-8">
        <h2 className="font-display text-xl">Your campaigns</h2>
        {data.campaigns.length === 0 && (
          <p className="mt-2 text-sm text-itv-muted">No campaigns yet. Upload your commercial below, then start one.</p>
        )}
        <div className="mt-3 space-y-3">
          {data.campaigns.map((c) => (
            <CampaignCard key={c.id} c={c} pricing={pricing} onChange={() => void mutate()} />
          ))}
        </div>
      </section>

      <Upload commercials={data.commercials} onDone={() => void mutate()} />

      {pricing && targets && (
        <NewCampaign pricing={pricing} targets={targets} commercials={data.commercials} />
      )}
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-3xl px-6 py-10">
      <p className="itv-eyebrow text-itv-accent">Advertise on Influence TV</p>
      {children}
    </div>
  );
}

function Pitch({ pricing }: { pricing?: Pricing }) {
  const p = pricing?.cpmCents;
  return (
    <>
      <h1 className="mt-1 font-display text-3xl">Run your commercial on Influence TV</h1>
      <p className="mt-2 text-sm text-itv-muted">
        Your ad plays in the breaks on our live channels and shows, on the website, phones, Roku and Fire TV. Upload a
        finished commercial (up to 60 seconds), choose where it runs, and pay only for the views you buy.
      </p>
      {p && (
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <Price label="Whole network" cpm={p.network} />
          <Price label="One channel" cpm={p.channel} />
          <Price label="One show" cpm={p.show} />
        </div>
      )}
      {pricing && (
        <p className="mt-2 text-xs text-itv-muted">
          Start from {money(pricing.minCents)}. Every commercial is reviewed against our{" "}
          <Link href="/content-standards" className="underline">Content Standards</Link> before it airs. Not approved means a full refund.
        </p>
      )}
    </>
  );
}

function Price({ label, cpm }: { label: string; cpm: number }) {
  return (
    <div className="rounded border border-itv-border bg-itv-surface p-3 text-sm">
      <p className="text-itv-muted">{label}</p>
      <p className="font-display text-2xl">{money(cpm)}</p>
      <p className="text-xs text-itv-muted">per 1,000 views · {num(Math.floor(100000 / cpm))} views per $100</p>
    </div>
  );
}

function Signup({ onDone }: { onDone: () => void }) {
  const { toast } = useToast();
  const [businessName, setBusinessName] = useState("");
  const [contactName, setContactName] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      await api.post("/api/advertisers/signup", {
        businessName,
        ...(contactName.trim() ? { contactName } : {}),
        ...(phone.trim() ? { phone } : {}),
      });
      onDone();
    } catch (e) {
      toast({ title: "Couldn't set up your account", description: errMsg(e, "Try again."), variant: "error" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-6 space-y-3 rounded border border-itv-border bg-itv-surface p-4">
      <h2 className="font-display text-xl">Set up your advertiser account</h2>
      <label className="block text-sm">Business name<input value={businessName} onChange={(e) => setBusinessName(e.target.value)} className={input} /></label>
      <label className="block text-sm">Your name (optional)<input value={contactName} onChange={(e) => setContactName(e.target.value)} className={input} /></label>
      <label className="block text-sm">Phone (optional)<input value={phone} onChange={(e) => setPhone(e.target.value)} className={input} /></label>
      <Button disabled={busy || businessName.trim().length < 2} onClick={go}>Create account</Button>
    </div>
  );
}

function Totals({ campaigns }: { campaigns: Campaign[] }) {
  const t = campaigns.reduce(
    (a, c) => ({
      views: a.views + c.impressions_served,
      week: a.week + c.views_7d,
      paid: a.paid + c.paid_cents - c.refunded_cents,
      spent: a.spent + Math.min(c.spent_cents, c.paid_cents),
    }),
    { views: 0, week: 0, paid: 0, spent: 0 }
  );
  return (
    <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
      <Stat label="Views" value={num(t.views)} />
      <Stat label="Last 7 days" value={num(t.week)} />
      <Stat label="Spent" value={money(t.spent)} />
      <Stat label="Left to spend" value={money(Math.max(0, t.paid - t.spent))} />
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded border border-itv-border bg-itv-surface p-3">
      <p className="text-xs text-itv-muted">{label}</p>
      <p className="font-display text-xl">{value}</p>
    </div>
  );
}

function CampaignCard({ c, pricing, onChange }: { c: Campaign; pricing?: Pricing; onChange: () => void }) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const { data: report } = useSWR<{ byDay: { day: string; views: number }[]; byPlace: { place: string; views: number }[] }>(
    open ? `/api/advertisers/campaigns/${c.id}/report` : null,
    swrFetcher
  );
  const where = c.target === "network" ? "Whole network" : c.target === "channel" ? `Channel: ${c.channel_name}` : `Show: ${c.show_title}`;
  const pct = c.impressions_target ? Math.min(100, Math.round((c.impressions_served / c.impressions_target) * 100)) : 0;
  const daysLeft =
    c.views_7d > 0 && c.impressions_target > c.impressions_served
      ? Math.ceil((c.impressions_target - c.impressions_served) / (c.views_7d / 7))
      : null;

  const act = async (path: string, body?: unknown) => {
    setBusy(true);
    try {
      const r = await api.post<{ data?: { checkoutUrl?: string } }>(`/api/advertisers/campaigns/${c.id}/${path}`, body);
      const url = (r.data as { data?: { checkoutUrl?: string } }).data?.checkoutUrl;
      if (url) window.location.href = url;
      else onChange();
    } catch (e) {
      toast({ title: "Couldn't do that", description: errMsg(e, "Try again."), variant: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded border border-itv-border bg-itv-surface p-4 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-semibold">{c.name ?? c.video_title}</p>
          <p className="text-itv-muted">{where} · {money(c.cpm_cents)} per 1,000 views</p>
        </div>
        <span className="rounded bg-itv-bg px-2 py-1 text-xs">
          {c.review_status === "approved" && !c.is_active ? "Paused" : STATUS[c.review_status]}
        </span>
      </div>
      {c.review_status === "rejected" && c.review_note && <p className="mt-2 text-itv-muted">{c.review_note}</p>}
      <div className="mt-3 h-2 rounded bg-itv-bg">
        <div className="h-2 rounded bg-itv-accent" style={{ width: `${pct}%` }} />
      </div>
      <p className="mt-1 text-xs text-itv-muted">
        {num(c.impressions_served)} of {num(c.impressions_target)} views · {money(Math.min(c.spent_cents, c.paid_cents))} spent of{" "}
        {money(c.paid_cents - c.refunded_cents)}
        {daysLeft ? ` · about ${daysLeft} day${daysLeft === 1 ? "" : "s"} left at this pace` : ""}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {c.review_status === "awaiting_payment" && (
          <Button disabled={busy} onClick={() => act("add-funds", { amountCents: pricing?.minCents ?? 10000 })}>
            Pay {money(pricing?.minCents ?? 10000)} to start
          </Button>
        )}
        {(c.review_status === "approved" || c.review_status === "pending") && (
          <Button variant="subtle" disabled={busy} onClick={() => act("add-funds", { amountCents: pricing?.minCents ?? 10000 })}>
            Add {money(pricing?.minCents ?? 10000)} of views
          </Button>
        )}
        {c.review_status === "approved" && (
          <Button variant="ghost" disabled={busy} onClick={() => act(c.is_active ? "pause" : "resume")}>
            {c.is_active ? "Pause" : "Resume"}
          </Button>
        )}
        <Button variant="ghost" onClick={() => setOpen((o) => !o)}>{open ? "Hide results" : "Results"}</Button>
      </div>
      {open && report && (
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          <div>
            <p className="text-xs text-itv-muted">Views by day (last 30 days)</p>
            {report.byDay.length === 0 && <p className="text-xs">No views yet.</p>}
            {report.byDay.map((d) => <p key={d.day} className="text-xs">{d.day}: {num(d.views)}</p>)}
          </div>
          <div>
            <p className="text-xs text-itv-muted">Where it played</p>
            {report.byPlace.length === 0 && <p className="text-xs">No views yet.</p>}
            {report.byPlace.map((p) => <p key={p.place} className="text-xs">{p.place}: {num(p.views)}</p>)}
          </div>
        </div>
      )}
    </div>
  );
}

function Upload({ commercials, onDone }: { commercials: Commercial[]; onDone: () => void }) {
  const { toast } = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [pct, setPct] = useState<number | null>(null);
  const go = async () => {
    if (!file) return;
    setPct(0);
    try {
      await uploadVideo(file, { title: title.trim() || file.name, hold: "true", type: "clip" }, setPct);
      toast({ title: "Uploaded", description: "It takes a few minutes to process." });
      setFile(null);
      setTitle("");
      onDone();
    } catch (e) {
      toast({ title: "Upload failed", description: errMsg(e, (e as Error)?.message ?? "Try again."), variant: "error" });
    } finally {
      setPct(null);
    }
  };
  return (
    <section className="mt-10">
      <h2 className="font-display text-xl">Your commercials</h2>
      <p className="mt-1 text-sm text-itv-muted">
        Upload a finished commercial, 15, 30 or 60 seconds, in MP4 or MOV. Landscape (16:9) looks best on TV.
      </p>
      <div className="mt-3 space-y-2">
        {commercials.map((v) => (
          <div key={v.id} className="flex items-center gap-3 rounded border border-itv-border bg-itv-surface p-2 text-sm">
            {v.thumbnail_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={v.thumbnail_url} alt="" className="h-12 w-20 rounded object-cover" />
            ) : (
              <div className="h-12 w-20 rounded bg-itv-bg" />
            )}
            <div className="flex-1">
              <p>{v.title}</p>
              <p className="text-xs text-itv-muted">
                {v.status === "uploading" || v.status === "processing" ? "Processing…" : "Ready"}
                {v.duration_seconds ? ` · ${Math.round(v.duration_seconds)}s` : ""}
                {v.duration_seconds && v.duration_seconds > 62 ? " · too long (60 seconds max)" : ""}
              </p>
            </div>
          </div>
        ))}
      </div>
      <div className="mt-3 space-y-2 rounded border border-itv-border bg-itv-surface p-4 text-sm">
        <label className="block">Name<input value={title} onChange={(e) => setTitle(e.target.value)} className={input} placeholder="Holiday sale :30" /></label>
        <input type="file" accept="video/mp4,video/quicktime,video/x-matroska,video/x-msvideo" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        <div>
          <Button disabled={!file || pct !== null} onClick={go}>{pct !== null ? `Uploading ${pct}%` : "Upload commercial"}</Button>
        </div>
      </div>
    </section>
  );
}

function NewCampaign({ pricing, targets, commercials }: { pricing: Pricing; targets: Targets; commercials: Commercial[] }) {
  const { toast } = useToast();
  const ready = commercials.filter(
    (v) => v.status !== "uploading" && v.status !== "processing" && (!v.duration_seconds || v.duration_seconds <= 62)
  );
  const [name, setName] = useState("");
  const [videoId, setVideoId] = useState("");
  const [target, setTarget] = useState<Target>("network");
  const [channelId, setChannelId] = useState("");
  const [showId, setShowId] = useState("");
  const [dollars, setDollars] = useState(String(pricing.minCents / 100));
  const [busy, setBusy] = useState(false);

  const cents = Math.round(Number(dollars) * 100) || 0;
  const views = useMemo(() => Math.floor((cents * 1000) / pricing.cpmCents[target]), [cents, target, pricing]);
  const valid =
    name.trim().length >= 2 &&
    videoId &&
    cents >= pricing.minCents &&
    cents <= pricing.maxCents &&
    (target !== "channel" || channelId) &&
    (target !== "show" || showId);

  const go = async () => {
    setBusy(true);
    try {
      const r = await api.post("/api/advertisers/campaigns", {
        name, videoId, target, amountCents: cents,
        ...(target === "channel" ? { channelId } : {}),
        ...(target === "show" ? { showId } : {}),
      });
      window.location.href = (r.data as { data: { checkoutUrl: string } }).data.checkoutUrl;
    } catch (e) {
      toast({ title: "Couldn't start the campaign", description: errMsg(e, "Try again."), variant: "error" });
      setBusy(false);
    }
  };

  return (
    <section className="mt-10">
      <h2 className="font-display text-xl">Start a campaign</h2>
      {ready.length === 0 ? (
        <p className="mt-2 text-sm text-itv-muted">Upload a commercial first. Once it&apos;s processed you can start a campaign here.</p>
      ) : (
        <div className="mt-3 space-y-3 rounded border border-itv-border bg-itv-surface p-4 text-sm">
          <label className="block">Campaign name<input value={name} onChange={(e) => setName(e.target.value)} className={input} placeholder="December promo" /></label>
          <label className="block">
            Commercial
            <select value={videoId} onChange={(e) => setVideoId(e.target.value)} className={input}>
              <option value="">Choose…</option>
              {ready.map((v) => <option key={v.id} value={v.id}>{v.title}</option>)}
            </select>
          </label>
          <fieldset>
            <legend>Where it runs</legend>
            <div className="mt-1 flex flex-wrap gap-3">
              {(["network", "channel", "show"] as Target[]).map((t) => (
                <label key={t} className="flex items-center gap-1">
                  <input type="radio" checked={target === t} onChange={() => setTarget(t)} />
                  {t === "network" ? "Whole network" : t === "channel" ? "One channel" : "One show"} ({money(pricing.cpmCents[t])}/1,000)
                </label>
              ))}
            </div>
          </fieldset>
          {target === "channel" && (
            <select value={channelId} onChange={(e) => setChannelId(e.target.value)} className={input}>
              <option value="">Choose a channel…</option>
              {targets.channels.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          )}
          {target === "show" && (
            <select value={showId} onChange={(e) => setShowId(e.target.value)} className={input}>
              <option value="">Choose a show…</option>
              {targets.shows.map((s) => <option key={s.id} value={s.id}>{s.title} ({s.channel_name})</option>)}
            </select>
          )}
          <label className="block">
            Budget (USD, at least {money(pricing.minCents)})
            <input type="number" min={pricing.minCents / 100} step={25} value={dollars} onChange={(e) => setDollars(e.target.value)} className={input} />
          </label>
          <p className="text-itv-muted">That buys about <strong>{num(views)}</strong> views.</p>
          <Button disabled={!valid || busy} onClick={go}>Pay {money(cents)} by card</Button>
          <p className="text-xs text-itv-muted">
            Your ad starts once we approve it, usually within a day. If we can&apos;t approve it, you get a full refund.
          </p>
        </div>
      )}
    </section>
  );
}
