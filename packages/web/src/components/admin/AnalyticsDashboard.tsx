"use client";
import { useState } from "react";
import useSWR from "swr";
import { api, swrFetcher } from "@/lib/api";
import { useToast } from "@/components/ui/Toast";

interface Data {
  days: number;
  watch: { viewers: number; hours: number; sessions: number; avgMinutesPerViewer: number };
  daily: { day: string; hours: number; viewers: number; moneyCents: number }[];
  platforms: { platform: string; viewers: number; hours: number }[];
  channels: {
    id: string; name: string; slug: string; mode: string; viewers: number; hours: number;
    peakLive: number; avgLive: number; adViews: number; moneyCents: number; giftsCents: number;
  }[];
  shows: {
    id: string; title: string; channel: string | null; transit: boolean; viewers: number; hours: number;
    avgMinutes: number; completion: number | null; starts: number; episodes: number;
  }[];
  videos: { id: string; title: string; channel: string | null; viewers: number; hours: number; completion: number | null }[];
  money: {
    grossCents: number; refundsCents: number; stripeFeesCents: number; keptCents: number; payments: number;
    byCategory: { app: string; category: string; label: string; payments: number; grossCents: number; keptCents: number }[];
    lastSyncedAt: string | null;
  };
  content: Record<string, number>;
  people: Record<string, number>;
  transit: Record<string, number>;
  ads: { views: number; revenueCents: number };
  errors?: Record<string, string>;
}

const money = (c: number) =>
  `$${(c / 100).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: c % 100 ? 2 : 0 })}`;
const num = (v: number) => v.toLocaleString("en-US");
const hrs = (h: number) => (h < 10 ? h.toFixed(1) : num(Math.round(h)));
const PLATFORM: Record<string, string> = { web: "Website", ios: "iPhone", android: "Android", firetv: "Fire TV", roku: "Roku" };

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="border border-itv-border bg-itv-surface p-4">
      <p className="text-[10px] font-extrabold uppercase tracking-[2px] text-itv-faint">{label}</p>
      <p className="mt-1 font-display text-2xl tabular-nums">{value}</p>
      {sub && <p className="mt-0.5 text-[12px] text-itv-muted">{sub}</p>}
    </div>
  );
}

/** One series of daily bars, with the value on hover. */
function DailyBars({ title, points, fmt }: { title: string; points: { day: string; v: number }[]; fmt: (v: number) => string }) {
  const max = Math.max(1, ...points.map((p) => p.v));
  const total = points.reduce((a, p) => a + p.v, 0);
  return (
    <div className="border border-itv-border bg-itv-surface p-4">
      <div className="mb-3 flex items-baseline justify-between">
        <p className="text-[13px] font-bold">{title}</p>
        <p className="text-[12px] text-itv-muted">Total {fmt(total)}</p>
      </div>
      <div className="flex h-32 items-end gap-[2px] border-b border-itv-border" role="img" aria-label={title}>
        {points.map((p) => (
          <div key={p.day} className="group relative flex h-full flex-1 items-end">
            <div
              className="w-full rounded-t-[3px] bg-itv-accent opacity-90 group-hover:opacity-100"
              style={{ height: `${p.v ? Math.max(2, (p.v / max) * 100) : 0}%` }}
            />
            <div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden -translate-x-1/2 whitespace-nowrap border border-itv-border bg-itv-bg px-2 py-1 text-[11px] group-hover:block">
              {new Date(p.day + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" })}: {fmt(p.v)}
            </div>
          </div>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[10px] text-itv-faint">
        <span>{points[0] && new Date(points[0].day + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span>
        <span>Today</span>
      </div>
    </div>
  );
}

function Table({ head, rows, empty }: { head: string[]; rows: React.ReactNode[][]; empty: string }) {
  return (
    <div className="overflow-x-auto border border-itv-border bg-itv-surface">
      <table className="w-full text-[13px]">
        <thead>
          <tr className="border-b border-itv-border text-left text-[10px] uppercase tracking-[1.5px] text-itv-faint">
            {head.map((h, i) => <th key={h} className={`px-3 py-2 font-extrabold ${i ? "text-right" : ""}`}>{h}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && <tr><td colSpan={head.length} className="px-3 py-4 text-itv-muted">{empty}</td></tr>}
          {rows.map((r, i) => (
            <tr key={i} className="border-b border-itv-border last:border-0">
              {r.map((c, j) => <td key={j} className={`px-3 py-2 ${j ? "text-right tabular-nums" : ""}`}>{c}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const btn = (on: boolean) =>
  `px-3 py-1.5 text-[11px] font-bold uppercase tracking-[1px] ${on ? "bg-itv-accent text-itv-on-accent" : "bg-itv-surface2 text-itv-muted"}`;

export function AnalyticsDashboard() {
  const { toast } = useToast();
  const [days, setDays] = useState(30);
  const [app, setApp] = useState<"all" | "influence" | "transit">("all");
  const [syncing, setSyncing] = useState(false);
  const { data, mutate, isLoading } = useSWR<Data>(`/api/admin/analytics?days=${days}&app=${app}`, swrFetcher, {
    refreshInterval: 60_000,
    shouldRetryOnError: false,
  });

  const sync = async () => {
    setSyncing(true);
    try {
      const r = await api.post("/api/admin/analytics/sync-money");
      toast({ title: `Payments updated (${(r.data as { data: { saved: number } }).data.saved} checked)` });
      void mutate();
    } catch {
      toast({ title: "Couldn't reach Stripe just now", variant: "error" });
    } finally {
      setSyncing(false);
    }
  };

  const d = data;
  return (
    <div>
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <div className="flex gap-1">
          {([["all", "Everything"], ["influence", "Influence TV"], ["transit", "Transit TV"]] as const).map(([v, l]) => (
            <button key={v} className={btn(app === v)} onClick={() => setApp(v)}>{l}</button>
          ))}
        </div>
        <div className="ml-auto flex gap-1">
          {[7, 30, 90, 365].map((n) => (
            <button key={n} className={btn(days === n)} onClick={() => setDays(n)}>{n === 365 ? "1 year" : `${n} days`}</button>
          ))}
        </div>
      </div>

      {!d ? (
        <p className="text-sm text-itv-muted">{isLoading ? "Loading…" : "Couldn't load the numbers."}</p>
      ) : (
        <div className="space-y-8">
          {d.errors && Object.keys(d.errors).length > 0 && (
            <div className="border border-itv-live bg-itv-surface px-4 py-3 text-[12px]">
              <p className="font-bold">Some numbers couldn&apos;t load: {Object.keys(d.errors).join(", ")}</p>
              {Object.entries(d.errors).map(([k, v]) => <p key={k} className="text-itv-muted">{k}: {v}</p>)}
            </div>
          )}
          {/* Headline */}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Tile label="Money kept" value={money(d.money.keptCents)} sub={`${num(d.money.payments)} payments · ${money(d.money.grossCents)} in`} />
            <Tile label="Viewers" value={num(d.watch.viewers)} sub={`${num(d.people.watching_now)} watching now`} />
            <Tile label="Hours watched" value={hrs(d.watch.hours)} sub={`${d.watch.avgMinutesPerViewer} min per viewer`} />
            <Tile label="Ad views" value={num(d.ads.views)} sub={`${num(d.people.new_users)} new sign-ups`} />
          </div>

          <div className="grid gap-3 lg:grid-cols-2">
            <DailyBars title="Hours watched per day" points={d.daily.map((p) => ({ day: p.day, v: p.hours }))} fmt={(v) => `${hrs(v)} h`} />
            <DailyBars title="Money kept per day" points={d.daily.map((p) => ({ day: p.day, v: p.moneyCents }))} fmt={money} />
          </div>

          {/* Money */}
          <section>
            <div className="mb-2 flex items-baseline justify-between gap-3">
              <h2 className="text-[18px] font-black">Money</h2>
              <p className="text-[12px] text-itv-muted">
                From Stripe{d.money.lastSyncedAt ? `, updated ${new Date(d.money.lastSyncedAt).toLocaleString()}` : ""}.{" "}
                <button onClick={sync} disabled={syncing} className="font-bold text-itv-accent">{syncing ? "Updating…" : "Update now"}</button>
              </p>
            </div>
            <div className="mb-3 grid grid-cols-2 gap-3 md:grid-cols-4">
              <Tile label="Came in" value={money(d.money.grossCents)} />
              <Tile label="Paid to sellers & channels" value={money(Math.max(0, d.money.grossCents - d.money.refundsCents - d.money.keptCents))} />
              <Tile label="Refunded" value={money(d.money.refundsCents)} />
              <Tile label="Stripe fees" value={money(d.money.stripeFeesCents)} />
            </div>
            <Table
              head={["Where it came from", "App", "Payments", "Came in", "Kept"]}
              empty="No payments in this period."
              rows={d.money.byCategory.map((c) => [
                c.label, c.app === "transit" ? "Transit TV" : "Influence TV", num(c.payments), money(c.grossCents), money(c.keptCents),
              ])}
            />
            <p className="mt-2 text-[12px] text-itv-faint">
              Transit Pass bought inside the iPhone or Android app is paid through Apple or Google, not Stripe, so it isn&apos;t in these totals.
              Active passes: {num(d.transit.active_passes)}.
            </p>
          </section>

          {/* Channels */}
          <section>
            <h2 className="mb-2 text-[18px] font-black">Channels</h2>
            <Table
              head={["Channel", "Viewers", "Hours", "Peak live", "Avg live", "Ad views", "Gifts", "Money"]}
              empty="No channels."
              rows={d.channels.map((c) => [
                <a key="n" href={`/live/${c.slug}`} className="hover:text-itv-accent">{c.name}</a>,
                num(c.viewers), hrs(c.hours), num(c.peakLive), c.avgLive, num(c.adViews), money(c.giftsCents), money(c.moneyCents),
              ])}
            />
          </section>

          {/* Shows */}
          <section>
            <h2 className="mb-1 text-[18px] font-black">Shows</h2>
            <p className="mb-2 text-[12px] text-itv-muted">
              &quot;Finished&quot; is how far into an episode people get on average. Low means people leave early.
            </p>
            <Table
              head={["Show", "Viewers", "Hours", "Min per viewer", "Finished", "Starts", "Episodes"]}
              empty="No show was watched in this period."
              rows={d.shows.map((s) => [
                <span key="t">{s.title} <span className="text-itv-faint">· {s.transit ? "Transit TV" : s.channel ?? ""}</span></span>,
                num(s.viewers), hrs(s.hours), s.avgMinutes, s.completion == null ? "–" : `${s.completion}%`, num(s.starts), s.episodes,
              ])}
            />
          </section>

          <div className="grid gap-6 lg:grid-cols-3">
            <section className="lg:col-span-2">
              <h2 className="mb-2 text-[18px] font-black">Top videos</h2>
              <Table
                head={["Video", "Viewers", "Hours", "Finished"]}
                empty="Nothing watched yet in this period."
                rows={d.videos.map((v) => [
                  <span key="t">{v.title} <span className="text-itv-faint">· {v.channel ?? ""}</span></span>,
                  num(v.viewers), hrs(v.hours), v.completion == null ? "–" : `${v.completion}%`,
                ])}
              />
            </section>
            <section>
              <h2 className="mb-2 text-[18px] font-black">Devices</h2>
              <Table
                head={["Device", "Viewers", "Hours"]}
                empty="No views yet."
                rows={d.platforms.map((p) => [PLATFORM[p.platform] ?? p.platform, num(p.viewers), hrs(p.hours)])}
              />
            </section>
          </div>

          {/* Content & Transit */}
          <section>
            <h2 className="mb-2 text-[18px] font-black">Content</h2>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Tile label="Videos ready" value={num(d.content.videos_ready)} sub={`${num(Math.round(d.content.library_seconds / 3600))} hours in the library`} />
              <Tile label="New uploads" value={num(d.content.new_uploads)} sub={`in the last ${d.days} days`} />
              <Tile label="Channels" value={num(d.content.channels)} sub={`${num(d.content.influence_shows)} Influence TV shows`} />
              <Tile label="Transit TV" value={`${num(d.content.transit_shows)} shows`} sub={`${num(d.content.transit_episodes)} episodes`} />
            </div>
          </section>

          <section>
            <h2 className="mb-2 text-[18px] font-black">Transit TV</h2>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Tile label="Episode starts" value={num(d.transit.episode_starts)} />
              <Tile label="Unlocked with coins" value={num(d.transit.coin_unlocks)} />
              <Tile label="Unlocked with an ad" value={num(d.transit.ad_unlocks)} />
              <Tile label="Active passes" value={num(d.transit.active_passes)} />
            </div>
          </section>

          <p className="text-[12px] text-itv-faint">
            Watch time is counted from the website and the phone app. Fire TV and Roku join with their next app update; until
            then their live viewers show up as ad views. People: {num(d.people.users)} accounts, {num(d.people.active_subs)} paid viewer subscriptions.
          </p>
        </div>
      )}
    </div>
  );
}
