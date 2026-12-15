"use client";
import { useState } from "react";
import useSWR from "swr";
import { api, swrFetcher } from "@/lib/api";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";

// Transit TV: which shows are in the app, how they're priced, what's
// featured, and the money they bring in. Episodes themselves are managed in
// each channel's Shows tab like everything else.

type Category = "drama" | "motivation" | "business" | "cooking" | "faith";

interface ShowRow {
  id: string;
  title: string;
  slug: string;
  status: "draft" | "published";
  poster_url: string | null;
  transit_category: Category | null;
  free_episodes: number | null;
  coin_price: number;
  featured_rank: number | null;
  tags: string[];
  genres?: string[];
  hidden_gem: boolean;
  channel_name: string;
  episode_count: number;
  not_vertical: number;
}

interface ShowsData {
  shows: ShowRow[];
  categories: Array<{ id: Category; name: string }>;
  genres?: Array<{ id: string; name: string }>;
  defaults: { freeEpisodes: number; coinPrice: number };
}

interface Overview {
  purchases: Array<{ source: string; cents_30d: number; cents_all: number; purchases_30d: number }>;
  unlocks: Array<{ method: string; n_30d: number; n_all: number }>;
  passes: Array<{ plan: string; source: string; active: number }>;
  wallets: number;
  coins_outstanding: number;
  topShows: Array<{ id: string; title: string; category: string; unlocks_30d: number; coins_30d: number }>;
}

interface LedgerRow {
  id: string;
  delta: number;
  reason: string;
  source: string | null;
  amount_cents: number | null;
  note: string | null;
  created_at: string;
  email: string;
  episode_title: string | null;
}

const field = "w-full rounded-md border border-itv-border bg-itv-bg px-3 py-2 text-[14px]";
const lbl = "mb-1.5 block text-xs font-medium uppercase tracking-wide text-itv-muted";
const money = (c: number) => `$${(c / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const errMsg = (e: unknown) =>
  (e as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message ?? "Something went wrong";

export default function AdminTransitPage() {
  const [tab, setTab] = useState<"shows" | "money" | "coins" | "setup">("shows");
  return (
    <div className="px-6 py-6">
      <h1 className="font-display text-2xl">Transit TV</h1>
      <p className="mt-1 max-w-2xl text-sm text-itv-muted">
        The Transit TV app (gettransittv.com) plays shows from across the network. Put a show in the app by giving it a category,
        choose how many episodes are free, the coin price of the rest, and what&apos;s featured. Upload and order episodes in the
        channel&apos;s Shows tab as usual.
      </p>
      <div className="mt-5 flex gap-2 border-b border-itv-border">
        {(["shows", "money", "coins", "setup"] as const).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${tab === t ? "border-itv-text text-itv-text" : "border-transparent text-itv-muted hover:text-itv-text"}`}
          >
            {t === "shows" ? "Shows in the app" : t === "money" ? "Money" : t === "coins" ? "Coins" : "Store setup"}
          </button>
        ))}
      </div>
      <div className="mt-5">{tab === "shows" ? <Shows /> : tab === "money" ? <Money /> : tab === "coins" ? <Coins /> : <StoreSetup />}</div>
    </div>
  );
}

function Shows() {
  const [q, setQ] = useState("");
  const { data, mutate, error } = useSWR<ShowsData>(`/api/transit/admin/shows?q=${encodeURIComponent(q)}`, swrFetcher);
  const inApp = (data?.shows ?? []).filter((s) => s.transit_category);
  const others = (data?.shows ?? []).filter((s) => !s.transit_category);

  return (
    <div className="space-y-6">
      <input className={`${field} max-w-sm`} placeholder="Find a show or channel" value={q} onChange={(e) => setQ(e.target.value)} />
      {error ? <p className="text-sm text-itv-live">{errMsg(error)}</p> : null}
      <section>
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-itv-muted">In the app ({inApp.length})</h2>
        <div className="space-y-2">
          {inApp.map((s) => (
            <ShowEditor key={s.id} show={s} data={data!} onSaved={() => void mutate()} />
          ))}
          {!inApp.length && <p className="text-sm text-itv-muted">No shows in Transit TV yet. Add one from the list below.</p>}
        </div>
      </section>
      <section>
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-itv-muted">Other shows on the network</h2>
        <div className="divide-y divide-itv-border rounded-lg border border-itv-border">
          {others.map((s) => (
            <AddRow key={s.id} show={s} data={data!} onSaved={() => void mutate()} />
          ))}
          {!others.length && <p className="p-4 text-sm text-itv-muted">No other shows match.</p>}
        </div>
      </section>
    </div>
  );
}

function AddRow({ show, data, onSaved }: { show: ShowRow; data: ShowsData; onSaved: () => void }) {
  const [cat, setCat] = useState<Category>("drama");
  const [busy, setBusy] = useState(false);
  const add = async () => {
    setBusy(true);
    try {
      await api.patch(`/api/transit/admin/shows/${show.id}`, {
        category: cat,
        // Dramas start with the usual free episodes; everything else starts free.
        freeEpisodes: cat === "drama" ? data.defaults.freeEpisodes : null,
        coinPrice: data.defaults.coinPrice,
      });
      onSaved();
    } catch (e) {
      alert(errMsg(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-3 p-3">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm">{show.title}</p>
        <p className="text-xs text-itv-muted">
          {show.channel_name} · {show.episode_count} episodes{show.status === "draft" ? " · draft" : ""}
        </p>
      </div>
      <select className={`${field} w-48`} value={cat} onChange={(e) => setCat(e.target.value as Category)}>
        {data.categories.map((c) => (
          <option key={c.id} value={c.id}>{c.name}</option>
        ))}
      </select>
      <Button size="sm" variant="ghost" isLoading={busy} onClick={add}>Add to Transit TV</Button>
    </div>
  );
}

function ShowEditor({ show, data, onSaved }: { show: ShowRow; data: ShowsData; onSaved: () => void }) {
  const [cat, setCat] = useState<Category>(show.transit_category ?? "drama");
  const [paid, setPaid] = useState(show.free_episodes !== null);
  const [free, setFree] = useState(String(show.free_episodes ?? data.defaults.freeEpisodes));
  const [price, setPrice] = useState(String(show.coin_price));
  const [rank, setRank] = useState(show.featured_rank ? String(show.featured_rank) : "");
  const [tags, setTags] = useState(show.tags.join(", "));
  const [gem, setGem] = useState(show.hidden_gem);
  const [genres, setGenres] = useState<string[]>(show.genres ?? []);
  const toggleGenre = (id: string) =>
    setGenres((g) => (g.includes(id) ? g.filter((x) => x !== id) : g.length >= 4 ? g : [...g, id]));
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  const save = async () => {
    setBusy(true);
    setSaved(false);
    try {
      await api.patch(`/api/transit/admin/shows/${show.id}`, {
        category: cat,
        freeEpisodes: paid ? Math.max(0, Number(free) || 0) : null,
        coinPrice: Math.min(1000, Math.max(1, Number(price) || data.defaults.coinPrice)),
        featuredRank: rank.trim() ? Math.max(1, Number(rank) || 1) : null,
        tags: tags.split(",").map((t) => t.trim()).filter(Boolean).slice(0, 12),
        hiddenGem: gem,
        genres,
      });
      setSaved(true);
      onSaved();
    } catch (e) {
      alert(errMsg(e));
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!confirm(`Take “${show.title}” out of the Transit TV app? Episodes viewers already unlocked stay theirs.`)) return;
    await api.patch(`/api/transit/admin/shows/${show.id}`, { category: null, featuredRank: null });
    onSaved();
  };

  const paidCount = paid ? Math.max(0, show.episode_count - (Number(free) || 0)) : 0;
  return (
    <div className="rounded-lg border border-itv-border bg-itv-surface p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-sm font-semibold">{show.title}</p>
          <p className="text-xs text-itv-muted">
            {show.channel_name} · {show.episode_count} episodes
            {paid ? ` · ${paidCount} paid at ${Number(price) || 0} coins` : " · all free"}
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {show.status === "draft" && <Badge>Draft: not visible</Badge>}
          {show.not_vertical > 0 && <Badge>{show.not_vertical} not vertical</Badge>}
          {show.featured_rank ? <Badge>Featured #{show.featured_rank}</Badge> : null}
          {show.hidden_gem ? <Badge>Hidden Gem</Badge> : null}
        </div>
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-5">
        <label className="block">
          <span className={lbl}>Category</span>
          <select className={field} value={cat} onChange={(e) => setCat(e.target.value as Category)}>
            {data.categories.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className={lbl}>Pricing</span>
          <select className={field} value={paid ? "paid" : "free"} onChange={(e) => setPaid(e.target.value === "paid")}>
            <option value="free">All episodes free</option>
            <option value="paid">Free, then coins</option>
          </select>
        </label>
        <label className="block">
          <span className={lbl}>Free episodes</span>
          <input className={field} type="number" min={0} max={500} value={free} disabled={!paid} onChange={(e) => setFree(e.target.value)} />
        </label>
        <label className="block">
          <span className={lbl}>Coins per episode</span>
          <input className={field} type="number" min={1} max={1000} value={price} disabled={!paid} onChange={(e) => setPrice(e.target.value)} />
        </label>
        <label className="block">
          <span className={lbl}>Featured spot</span>
          <input className={field} type="number" min={1} max={999} placeholder="Not featured" value={rank} onChange={(e) => setRank(e.target.value)} />
        </label>
      </div>
      {data.genres?.length ? (
        <div className="mt-3">
          <span className={lbl}>Genres (up to 4; each gets a Browse chip and a row in the app)</span>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {data.genres.map((g) => {
              const on = genres.includes(g.id);
              return (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => toggleGenre(g.id)}
                  className={`rounded-full border px-3 py-1 text-xs ${on ? "border-itv-accent bg-itv-accent text-white" : "border-itv-border text-itv-muted hover:text-white"}`}
                >
                  {g.name}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
      <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
        <label className="block">
          <span className={lbl}>Extra tags (optional, comma separated; searchable and shown on the show)</span>
          <input className={field} value={tags} onChange={(e) => setTags(e.target.value)} placeholder="Marriage, Second Chances, Faith Journey" />
        </label>
        <label className="flex items-center gap-2 pb-2 text-sm">
          <input type="checkbox" checked={gem} onChange={(e) => setGem(e.target.checked)} />
          Hidden Gem
        </label>
      </div>
      <p className="mt-1 text-xs text-itv-muted">
        Featured spot 1–5 is the home carousel; every featured show is in Must-sees. Trending and New fill themselves.
      </p>
      <div className="mt-3 flex items-center gap-2">
        <Button size="sm" isLoading={busy} onClick={save}>Save</Button>
        <Button size="sm" variant="ghost" onClick={remove}>Remove from app</Button>
        {saved && <span className="text-xs text-itv-muted">Saved</span>}
      </div>
    </div>
  );
}

function Money() {
  const { data, error } = useSWR<Overview>("/api/transit/admin/overview", swrFetcher);
  if (error) return <p className="text-sm text-itv-live">{errMsg(error)}</p>;
  if (!data) return <p className="text-sm text-itv-muted">Loading…</p>;
  const sum = (k: "cents_30d" | "cents_all") => data.purchases.reduce((n, p) => n + p[k], 0);
  const passCount = data.passes.reduce((n, p) => n + p.active, 0);
  const unlocks = (m: string) => data.unlocks.find((u) => u.method === m)?.n_30d ?? 0;
  const tiles = [
    { label: "Coin sales, 30 days", value: money(sum("cents_30d")) },
    { label: "Coin sales, all time", value: money(sum("cents_all")) },
    { label: "Active Transit Passes", value: passCount.toLocaleString() },
    { label: "Unlocks with coins, 30 days", value: unlocks("coins").toLocaleString() },
    { label: "Unlocks with ads, 30 days", value: unlocks("ad").toLocaleString() },
    { label: "Coins held by viewers", value: data.coins_outstanding.toLocaleString() },
  ];
  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-3">
        {tiles.map((t) => (
          <div key={t.label} className="rounded-lg border border-itv-border bg-itv-surface p-4">
            <p className="text-xs uppercase tracking-wide text-itv-muted">{t.label}</p>
            <p className="mt-1 text-2xl font-semibold">{t.value}</p>
          </div>
        ))}
      </div>
      <p className="text-xs text-itv-muted">
        Coin sales are what viewers paid, before Apple, Google or Stripe fees. Transit Pass revenue is in Billing (web) and in
        App Store Connect / Google Play (app).
      </p>
      <section>
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-itv-muted">Passes by store</h2>
        <div className="flex flex-wrap gap-2">
          {data.passes.map((p) => (
            <Badge key={`${p.plan}-${p.source}`}>{p.plan} · {p.source}: {p.active}</Badge>
          ))}
          {!data.passes.length && <p className="text-sm text-itv-muted">No active passes yet.</p>}
        </div>
      </section>
      <section>
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-itv-muted">Top shows, last 30 days</h2>
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase tracking-wide text-itv-muted">
            <tr><th className="py-2">Show</th><th>Category</th><th className="text-right">Unlocks</th><th className="text-right">Coins spent</th></tr>
          </thead>
          <tbody className="divide-y divide-itv-border">
            {data.topShows.map((s) => (
              <tr key={s.id}>
                <td className="py-2">{s.title}</td>
                <td className="text-itv-muted">{s.category}</td>
                <td className="text-right">{s.unlocks_30d.toLocaleString()}</td>
                <td className="text-right">{s.coins_30d.toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}

function Coins() {
  const [email, setEmail] = useState("");
  const [coins, setCoins] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const { data, mutate } = useSWR<LedgerRow[]>(`/api/transit/admin/ledger?email=${encodeURIComponent(filter)}`, swrFetcher);

  const grant = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = (await api.post("/api/transit/admin/grant", { email: email.trim(), coins: Number(coins), note: note.trim() })).data.data as { coins: number };
      setMsg(`Done. ${email.trim()} now has ${r.coins.toLocaleString()} coins.`);
      setCoins("");
      setNote("");
      void mutate();
    } catch (e) {
      setMsg(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <section className="max-w-xl rounded-lg border border-itv-border bg-itv-surface p-4">
        <h2 className="text-sm font-semibold">Give or take back coins</h2>
        <p className="mt-1 text-xs text-itv-muted">For support: a viewer charged without coins, a contest prize, a goodwill credit. Use a negative number to take coins back.</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_120px]">
          <label className="block"><span className={lbl}>Viewer email</span><input className={field} value={email} onChange={(e) => setEmail(e.target.value)} /></label>
          <label className="block"><span className={lbl}>Coins</span><input className={field} type="number" value={coins} onChange={(e) => setCoins(e.target.value)} /></label>
        </div>
        <label className="mt-3 block"><span className={lbl}>Reason (kept in the log)</span><input className={field} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></label>
        <div className="mt-3 flex items-center gap-3">
          <Button size="sm" isLoading={busy} disabled={!email || !Number(coins) || note.trim().length < 2} onClick={grant}>Save</Button>
          {msg && <span className="text-xs text-itv-muted">{msg}</span>}
        </div>
      </section>
      <section>
        <div className="mb-2 flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-itv-muted">Coin activity</h2>
          <input className={`${field} max-w-xs`} placeholder="Filter by viewer email" value={filter} onChange={(e) => setFilter(e.target.value)} />
        </div>
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase tracking-wide text-itv-muted">
            <tr><th className="py-2">When</th><th>Viewer</th><th>What</th><th className="text-right">Coins</th><th className="text-right">Paid</th></tr>
          </thead>
          <tbody className="divide-y divide-itv-border">
            {(data ?? []).map((r) => (
              <tr key={r.id}>
                <td className="py-2 text-itv-muted">{new Date(r.created_at).toLocaleString()}</td>
                <td>{r.email}</td>
                <td>{r.reason}{r.source ? ` · ${r.source}` : ""}{r.episode_title ? ` · ${r.episode_title}` : ""}{r.note ? ` · ${r.note}` : ""}</td>
                <td className={`text-right ${r.delta < 0 ? "text-itv-muted" : ""}`}>{r.delta > 0 ? "+" : ""}{r.delta.toLocaleString()}</td>
                <td className="text-right">{r.amount_cents ? money(r.amount_cents) : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!data?.length && <p className="mt-2 text-sm text-itv-muted">No coin activity yet.</p>}
      </section>
    </div>
  );
}

interface StoreSetupData {
  webhookUrl: string;
  authorization: string;
  fromEnv: boolean;
}

// What to paste into RevenueCat → Integrations → Webhooks. The password stays
// hidden until a super admin asks for it, and is copied straight to the clipboard.
function StoreSetup() {
  const [data, setData] = useState<StoreSetupData | null>(null);
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const load = async (): Promise<StoreSetupData | null> => {
    if (data) return data;
    setBusy(true);
    setMsg(null);
    try {
      const d = (await api.get("/api/transit/admin/store-setup")).data.data as StoreSetupData;
      setData(d);
      return d;
    } catch (e) {
      setMsg(errMsg(e));
      return null;
    } finally {
      setBusy(false);
    }
  };
  const copy = async (what: "url" | "auth") => {
    const d = await load();
    if (!d) return;
    await navigator.clipboard.writeText(what === "url" ? d.webhookUrl : d.authorization);
    setMsg(what === "url" ? "Webhook URL copied." : "Password copied. Paste it into RevenueCat's Authorization header field.");
  };

  return (
    <section className="max-w-2xl rounded-lg border border-itv-border bg-itv-surface p-4">
      <h2 className="text-sm font-semibold">RevenueCat webhook</h2>
      <p className="mt-1 text-xs text-itv-muted">
        In RevenueCat, open the Transit TV project → Integrations → Webhooks → Add webhook. Paste the URL below, and paste the
        password into the Authorization header field. App Store and Google Play purchases then reach Transit TV.
      </p>
      <div className="mt-4 space-y-3">
        <div>
          <span className={lbl}>Webhook URL</span>
          <div className="flex gap-2">
            <input className={field} readOnly value="https://app.influencetvnetwork.com/api/transit/revenuecat" />
            <Button size="sm" variant="subtle" onClick={() => copy("url")}>Copy</Button>
          </div>
        </div>
        <div>
          <span className={lbl}>Authorization header (password)</span>
          <div className="flex gap-2">
            <input className={field} readOnly type={shown ? "text" : "password"} value={data?.authorization ?? "••••••••••••••••"} />
            <Button size="sm" variant="subtle" isLoading={busy} onClick={async () => { if (await load()) setShown((v) => !v); }}>{shown ? "Hide" : "Show"}</Button>
            <Button size="sm" onClick={() => copy("auth")}>Copy</Button>
          </div>
          {data?.fromEnv && <p className="mt-1 text-xs text-itv-muted">This one comes from the server&apos;s settings file.</p>}
        </div>
        {msg && <p className="text-xs text-itv-muted">{msg}</p>}
      </div>
    </section>
  );
}
