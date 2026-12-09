"use client";
import { useEffect, useState } from "react";
import useSWR from "swr";
import { Copy } from "lucide-react";
import { api, apiPost, swrFetcher } from "@/lib/api";
import { money } from "@/lib/rateCard";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Spinner } from "@/components/ui/Spinner";
import { useToast } from "@/components/ui/Toast";
import { apiError } from "./shared";

interface Order {
  id: string; app_name: string; platforms: string[]; notes: string | null; status: string; status_note: string | null;
  subscription_status: string | null; paid_at: string | null; created_at: string;
}
interface State {
  embed: { status: string | null; active: boolean; domains: string[]; url: string; channelApproved: boolean };
  appOrders: Order[];
  prices: { embedMonthlyCents: number; appsMonthlyCents: number; appsSetupCents: number };
  access: "owner" | "manager" | "staff";
}

const PLATFORM = { fire_tv: "Fire TV", roku: "Roku", ios: "iPhone and iPad", android: "Android" } as const;
const STATUS: Record<string, { label: string; tone: "neutral" | "warn" | "success" | "accent" | "live" }> = {
  paid: { label: "Paid: we're starting", tone: "accent" },
  building: { label: "Being built", tone: "warn" },
  in_review: { label: "With the app stores", tone: "warn" },
  live: { label: "Live", tone: "success" },
  canceled: { label: "Cancelled", tone: "neutral" },
};
const field = "w-full rounded-md border border-itv-border bg-itv-bg px-3 py-2 text-[14px]";

export function WhiteLabelTab({ channelId, canManage }: { channelId: string; canManage: boolean }) {
  const { toast } = useToast();
  const { data, mutate } = useSWR<State>(`/api/whitelabel/channels/${channelId}`, swrFetcher, { shouldRetryOnError: false });
  const [domains, setDomains] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [app, setApp] = useState({ appName: "", notes: "", platforms: ["fire_tv", "roku", "ios", "android"] as string[] });
  const [returned, setReturned] = useState<string | null>(null);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get("embed")) setReturned("embed");
    else if (q.get("apps")) setReturned("apps");
    // The payment can land a moment after the redirect.
    if (q.get("embed") || q.get("apps")) {
      const t = setTimeout(() => void mutate(), 3000);
      return () => clearTimeout(t);
    }
  }, [mutate]);
  useEffect(() => {
    if (data) setDomains(data.embed.domains.join("\n"));
  }, [data]);

  if (!data) return <Spinner />;
  const { embed, prices } = data;

  const go = async (key: string, path: string, body?: unknown) => {
    setBusy(key);
    try {
      const r = await apiPost<{ url: string }>(path, body);
      window.location.href = r.url;
    } catch (e) {
      toast({ title: apiError(e, "That didn’t work"), variant: "error" });
      setBusy(null);
    }
  };
  const saveDomains = async () => {
    setBusy("domains");
    try {
      await api.put(`/api/whitelabel/channels/${channelId}/embed/domains`, { domains: domains.split(/[\s,]+/).filter(Boolean) });
      toast({ title: "Websites saved" });
      void mutate();
    } catch (e) {
      toast({ title: apiError(e, "Couldn’t save those websites"), variant: "error" });
    }
    setBusy(null);
  };
  const code = `<iframe src="${embed.url}" width="100%" height="720" style="border:0;max-width:1280px" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen title="Watch"></iframe>`;

  return (
    <div className="max-w-4xl space-y-10">
      {/* ── Embed ── */}
      <section>
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-[18px] font-black">Embed on your website</h2>
          {embed.active ? <Badge tone="success">On</Badge> : embed.status ? <Badge tone="warn">{embed.status.replace("_", " ")}</Badge> : null}
        </div>
        <p className="mt-1 text-[13px] text-itv-muted">
          Your channel&rsquo;s player and library inside your own website, {money(prices.embedMonthlyCents)}/month. Viewers watch
          without leaving your site; ads still play, and your share of ad money is paid as usual.
        </p>
        {returned === "embed" && !embed.active ? <p className="mt-2 text-[13px] text-itv-warn">Thanks! Turning it on can take a few seconds.</p> : null}
        {!embed.channelApproved ? (
          <p className="mt-3 border border-itv-border px-4 py-3 text-[13px]">The embed starts working once your channel is approved. You can set it up now.</p>
        ) : null}

        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <div className="border border-itv-border bg-itv-surface p-4">
            <p className="text-[13px] font-bold">1. Your websites</p>
            <p className="mt-1 text-[12px] text-itv-muted">One per line, like gracekitchen.com. Its subdomains (www, watch…) work too. The player only shows on these.</p>
            <textarea className={`${field} mt-2 min-h-[90px] font-mono text-[13px]`} value={domains} onChange={(e) => setDomains(e.target.value)} disabled={!canManage} placeholder="gracekitchen.com" />
            {canManage ? <Button size="sm" variant="subtle" className="mt-2" isLoading={busy === "domains"} onClick={() => void saveDomains()}>Save websites</Button> : null}
          </div>
          <div className="border border-itv-border bg-itv-surface p-4">
            <p className="text-[13px] font-bold">2. {embed.active ? "Manage Embed" : "Turn on Embed"}</p>
            <p className="mt-1 text-[12px] text-itv-muted">
              {embed.active ? "Change your card, see invoices or cancel." : `${money(prices.embedMonthlyCents)} a month, cancel any time.`}
            </p>
            {canManage ? (
              <Button size="sm" className="mt-3" variant={embed.active ? "subtle" : "primary"} isLoading={busy === "embed"} onClick={() => void go("embed", `/api/whitelabel/channels/${channelId}/embed/checkout`)}>
                {embed.active ? "Manage billing" : `Turn on Embed (${money(prices.embedMonthlyCents)}/mo)`}
              </Button>
            ) : <p className="mt-3 text-[12px] text-itv-faint">The channel&rsquo;s owner turns this on.</p>}
          </div>
        </div>

        <div className="mt-4 border border-itv-border bg-itv-surface p-4">
          <p className="text-[13px] font-bold">3. Paste this where the player should go</p>
          <pre className="mt-2 overflow-x-auto whitespace-pre-wrap break-all bg-itv-bg p-3 font-mono text-[12px] text-itv-muted">{code}</pre>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button size="sm" variant="subtle" onClick={() => void navigator.clipboard.writeText(code).then(() => toast({ title: "Code copied" }))}>
              <Copy size={13} /> Copy code
            </Button>
            {embed.active ? <a href={embed.url} target="_blank" rel="noopener" className="px-2 py-1.5 text-[12px] text-itv-accent">Preview</a> : null}
          </div>
          <p className="mt-2 text-[11px] text-itv-faint">Works in WordPress (Custom HTML block), Squarespace (Code block), Wix (Embed HTML) and any website builder that takes HTML.</p>
        </div>
      </section>

      {/* ── Branded apps ── */}
      <section>
        <h2 className="text-[18px] font-black">Your own branded apps</h2>
        <p className="mt-1 text-[13px] text-itv-muted">
          Fire TV, Roku, iPhone and Android apps under your name and logo, running on Influence TV. {money(prices.appsSetupCents)} setup,
          then {money(prices.appsMonthlyCents)}/month. Our team builds and submits them, and keeps you posted here and by email.
        </p>
        {returned === "apps" ? <p className="mt-2 text-[13px] text-itv-success">Thanks for your order! Our team will be in touch within two business days.</p> : null}

        {data.appOrders.length ? (
          <div className="mt-4 divide-y divide-itv-border border border-itv-border">
            {data.appOrders.map((o) => (
              <div key={o.id} className="bg-itv-surface p-4 text-[13px]">
                <div className="flex flex-wrap items-center gap-3">
                  <p className="font-bold">{o.app_name}</p>
                  <Badge tone={STATUS[o.status]?.tone ?? "neutral"}>{STATUS[o.status]?.label ?? o.status}</Badge>
                  <span className="text-[12px] text-itv-muted">{o.platforms.map((p) => PLATFORM[p as keyof typeof PLATFORM] ?? p).join(", ")}</span>
                </div>
                {o.status_note ? <p className="mt-2 text-itv-muted">{o.status_note}</p> : null}
              </div>
            ))}
          </div>
        ) : null}

        {canManage && !data.appOrders.some((o) => o.status !== "canceled") ? (
          <form
            className="mt-4 space-y-3 border border-itv-border bg-itv-surface p-4"
            onSubmit={(e) => {
              e.preventDefault();
              void go("apps", `/api/whitelabel/channels/${channelId}/apps/checkout`, { appName: app.appName.trim(), platforms: app.platforms, ...(app.notes.trim() ? { notes: app.notes.trim() } : {}) });
            }}
          >
            <label className="block">
              <span className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-itv-muted">App name (as it shows in the app stores)</span>
              <input className={field} value={app.appName} onChange={(e) => setApp({ ...app, appName: e.target.value })} minLength={2} maxLength={100} required placeholder="Grace Kitchen TV" />
            </label>
            <fieldset>
              <legend className="mb-1.5 text-xs font-medium uppercase tracking-wide text-itv-muted">Platforms</legend>
              <div className="flex flex-wrap gap-4 text-[13px]">
                {(Object.keys(PLATFORM) as (keyof typeof PLATFORM)[]).map((p) => (
                  <label key={p} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={app.platforms.includes(p)}
                      onChange={(e) => setApp({ ...app, platforms: e.target.checked ? [...app.platforms, p] : app.platforms.filter((x) => x !== p) })}
                    />
                    {PLATFORM[p]}
                  </label>
                ))}
              </div>
            </fieldset>
            <label className="block">
              <span className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-itv-muted">Anything we should know (optional)</span>
              <textarea className={`${field} min-h-[70px]`} value={app.notes} onChange={(e) => setApp({ ...app, notes: e.target.value })} maxLength={2000} placeholder="Brand colours, launch date, existing app store accounts…" />
            </label>
            <Button type="submit" isLoading={busy === "apps"} disabled={!app.platforms.length || app.appName.trim().length < 2}>
              Order apps ({money(prices.appsSetupCents)} + {money(prices.appsMonthlyCents)}/mo)
            </Button>
          </form>
        ) : null}
      </section>
    </div>
  );
}
