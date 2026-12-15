"use client";
import { useState, type FormEvent } from "react";
import useSWR from "swr";
import { Plus, Trash2 } from "lucide-react";
import { api, swrFetcher } from "@/lib/api";
import { Badge, Button, Spinner, Tabs } from "@/components/ui";
import { ErrorLine, PageHeader, Section } from "@/components/factory/FactoryUI";
import {
  DAY_LABELS,
  FACTORY_API,
  RATINGS,
  SEGMENT_KINDS,
  SEGMENT_LABELS,
  TRANSIT_CATEGORIES,
  TRANSIT_CATEGORY_LABELS,
  destinationLabel,
  errMsg,
  fieldCls,
  formatDuration,
  labelCls,
  transitCategoryLabel,
  useFactoryMe,
  type ClockSegment,
  type Collection,
  type LinearChannel,
  type ProgrammingBlock,
  type ProgrammingClock,
  type SegmentKind,
} from "@/lib/factory";

const TABS = [
  { value: "collections", label: "Collections" },
  { value: "clocks", label: "Programming clocks" },
  { value: "dayparts", label: "Dayparts" },
];

export default function ProgrammingPage() {
  const [tab, setTab] = useState("collections");
  return (
    <div className="px-6 py-6">
      <PageHeader
        title="Programming"
        subtitle="Collections group series for the Transit TV app; each needs a Transit category or its shows are not listed. Clocks set the order and length of each segment. Dayparts decide which collections air on a linear channel, and when."
      />
      <Tabs items={TABS} value={tab} onChange={setTab} className="mb-4" />
      {tab === "collections" ? <Collections /> : tab === "clocks" ? <Clocks /> : <Dayparts />}
    </div>
  );
}

/** Clock offset as m:ss (0:00, 4:25). */
function clockTime(sec: number): string {
  const s = Math.round(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 120);
}

// ───────────────────────── collections ─────────────────────────
function Collections() {
  const perms = useFactoryMe();
  const { data, error, mutate } = useSWR<Collection[]>(`${FACTORY_API}/collections`, swrFetcher);
  const [editing, setEditing] = useState<Collection | "new" | null>(null);
  if (error) return <ErrorLine>{errMsg(error)}</ErrorLine>;
  if (!data) return <div className="grid place-items-center py-16"><Spinner /></div>;
  return (
    <>
      {perms.canProgram ? (
        <div className="mb-3 flex justify-end">
          <Button size="sm" variant="primary" onClick={() => setEditing("new")}><Plus size={14} /> New collection</Button>
        </div>
      ) : null}
      {editing ? <CollectionForm initial={editing === "new" ? null : editing} onDone={() => { setEditing(null); void mutate(); }} /> : null}
      <div className="overflow-x-auto rounded-lg border border-itv-border">
        <table className="w-full min-w-[860px] text-sm">
          <thead className="bg-itv-surface text-left text-[11px] uppercase tracking-wide text-itv-muted">
            <tr>
              <th className="px-3 py-2 font-medium">Collection</th>
              <th className="px-3 py-2 font-medium">Runtime</th>
              <th className="px-3 py-2 font-medium">Max rating</th>
              <th className="px-3 py-2 font-medium">Ads</th>
              <th className="px-3 py-2 font-medium">Transit category</th>
              <th className="px-3 py-2 font-medium">Destinations</th>
              <th className="px-3 py-2 font-medium">Series / published</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody className="divide-y divide-itv-border">
            {data.map((c) => (
              <tr key={c.id} className={c.status === "archived" ? "opacity-60" : undefined}>
                <td className="px-3 py-2.5">
                  <p className="font-medium">{c.name} {c.status === "archived" ? <Badge tone="neutral">Archived</Badge> : null}</p>
                  {c.description ? <p className="line-clamp-1 text-xs text-itv-muted">{c.description}</p> : null}
                </td>
                <td className="px-3 py-2.5 tabular-nums">{formatDuration(c.default_runtime_seconds)}</td>
                <td className="px-3 py-2.5">{c.max_rating}</td>
                <td className="px-3 py-2.5">{c.ads_allowed ? `Up to ${c.max_ad_seconds}s` : "None"}</td>
                <td className="px-3 py-2.5 text-xs">
                  {c.transit_category ? transitCategoryLabel(c.transit_category) : (
                    <span title="Shows in this collection are not listed in the Transit TV app until a category is set"><Badge tone="warn">Not visible in Transit app: no category</Badge></span>
                  )}
                </td>
                <td className="px-3 py-2.5 text-xs">{c.destinations.map(destinationLabel).join(", ") || "Nowhere yet"}</td>
                <td className="px-3 py-2.5 tabular-nums">{c.series_count} / {c.published_episodes}</td>
                <td className="px-3 py-2.5 text-right">
                  {perms.canProgram ? <Button size="sm" variant="ghost" onClick={() => setEditing(c)}>Edit</Button> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function CollectionForm({ initial, onDone }: { initial: Collection | null; onDone: () => void }) {
  const { data: channels } = useSWR<LinearChannel[]>(`${FACTORY_API}/programming/channels`, swrFetcher);
  const [f, setF] = useState({
    name: initial?.name ?? "",
    slug: initial?.slug ?? "",
    description: initial?.description ?? "",
    default_runtime_seconds: initial?.default_runtime_seconds ?? 300,
    max_rating: initial?.max_rating ?? "G",
    ads_allowed: initial?.ads_allowed ?? true,
    max_ad_seconds: initial?.max_ad_seconds ?? 30,
    transit_category: initial?.transit_category ?? "",
    channel_id: initial?.channel_id ?? "",
    status: initial?.status ?? "active",
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    const body = {
      name: f.name.trim(),
      slug: f.slug.trim(),
      description: f.description.trim() || null,
      default_runtime_seconds: Number(f.default_runtime_seconds),
      max_rating: f.max_rating,
      ads_allowed: f.ads_allowed,
      max_ad_seconds: Number(f.max_ad_seconds),
      // Micro-series air only in the Transit TV app.
      destinations: ["transit_app"],
      transit_category: f.transit_category || null,
      channel_id: f.channel_id || null,
      status: f.status,
    };
    try {
      if (initial) await api.patch(`${FACTORY_API}/collections/${initial.id}`, body);
      else await api.post(`${FACTORY_API}/collections`, body);
      onDone();
    } catch (e2) {
      setErr(errMsg(e2));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title={initial ? `Edit ${initial.name}` : "New collection"} className="mb-4">
      <form onSubmit={submit} className="grid gap-3 md:grid-cols-3">
        <div>
          <label className={labelCls} htmlFor="c-name">Name</label>
          <input id="c-name" className={fieldCls} required minLength={2} value={f.name}
            onChange={(e) => { set("name", e.target.value); if (!initial) set("slug", slugify(e.target.value)); }} />
        </div>
        <div>
          <label className={labelCls} htmlFor="c-slug">Slug</label>
          <input id="c-slug" className={fieldCls} required pattern="[a-z0-9]+(-[a-z0-9]+)*" value={f.slug} onChange={(e) => set("slug", e.target.value)} />
        </div>
        <div>
          <label className={labelCls} htmlFor="c-status">Status</label>
          <select id="c-status" className={fieldCls} value={f.status} onChange={(e) => set("status", e.target.value as "active" | "archived")}>
            <option value="active">Active</option>
            <option value="archived">Archived</option>
          </select>
        </div>
        <div className="md:col-span-3">
          <label className={labelCls} htmlFor="c-desc">Description</label>
          <input id="c-desc" className={fieldCls} value={f.description} onChange={(e) => set("description", e.target.value)} />
        </div>
        <div>
          <label className={labelCls} htmlFor="c-runtime">Default runtime (seconds)</label>
          <input id="c-runtime" type="number" min={30} max={1800} className={fieldCls} value={f.default_runtime_seconds} onChange={(e) => set("default_runtime_seconds", Number(e.target.value))} />
        </div>
        <div>
          <label className={labelCls} htmlFor="c-rating">Highest rating allowed</label>
          <select id="c-rating" className={fieldCls} value={f.max_rating} onChange={(e) => set("max_rating", e.target.value)}>
            {RATINGS.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
        </div>
        <div>
          <label className={labelCls} htmlFor="c-channel">Publish under channel</label>
          <select id="c-channel" className={fieldCls} value={f.channel_id} onChange={(e) => set("channel_id", e.target.value)}>
            <option value="">Transit TV (default)</option>
            {(channels ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={f.ads_allowed} onChange={(e) => set("ads_allowed", e.target.checked)} /> Ads allowed
        </label>
        <div>
          <label className={labelCls} htmlFor="c-ads">Ad seconds per break, at most</label>
          <input id="c-ads" type="number" min={0} max={300} disabled={!f.ads_allowed} className={fieldCls} value={f.max_ad_seconds} onChange={(e) => set("max_ad_seconds", Number(e.target.value))} />
        </div>
        <div>
          <label className={labelCls} htmlFor="c-category">Transit category</label>
          <select id="c-category" className={fieldCls} required value={f.transit_category} onChange={(e) => set("transit_category", e.target.value)}>
            <option value="">Pick a category…</option>
            {TRANSIT_CATEGORIES.map((c) => <option key={c} value={c}>{TRANSIT_CATEGORY_LABELS[c]}</option>)}
          </select>
          <p className="mt-1 text-[11px] text-itv-muted">The Transit TV app lists shows by category; without one the collection&apos;s shows are not visible there.</p>
        </div>
        <p className="self-end text-[11px] text-itv-muted">Airs on the Transit TV app only. Micro-series do not go to Influence TV On Demand or linear channels.</p>
        <div className="flex items-center gap-2 md:col-span-3">
          <Button type="submit" size="sm" variant="primary" isLoading={busy}>{initial ? "Save" : "Create"}</Button>
          <Button type="button" size="sm" variant="ghost" onClick={onDone}>Cancel</Button>
          {err ? <ErrorLine>{err}</ErrorLine> : null}
        </div>
      </form>
    </Section>
  );
}

// ───────────────────────── clocks ─────────────────────────
function Clocks() {
  const perms = useFactoryMe();
  const { data, error, mutate } = useSWR<ProgrammingClock[]>(`${FACTORY_API}/clocks`, swrFetcher);
  const [editing, setEditing] = useState<ProgrammingClock | "new" | null>(null);
  const [err, setErr] = useState("");
  if (error) return <ErrorLine>{errMsg(error)}</ErrorLine>;
  if (!data) return <div className="grid place-items-center py-16"><Spinner /></div>;
  const remove = async (k: ProgrammingClock) => {
    if (!confirm(`Delete the clock “${k.name}”?`)) return;
    setErr("");
    try { await api.delete(`${FACTORY_API}/clocks/${k.id}`); void mutate(); } catch (e) { setErr(errMsg(e)); }
  };
  return (
    <>
      {perms.canProgram ? (
        <div className="mb-3 flex justify-end">
          <Button size="sm" variant="primary" onClick={() => setEditing("new")}><Plus size={14} /> New clock</Button>
        </div>
      ) : null}
      {err ? <div className="mb-3"><ErrorLine>{err}</ErrorLine></div> : null}
      {editing ? <ClockForm initial={editing === "new" ? null : editing} onDone={() => { setEditing(null); void mutate(); }} /> : null}
      <div className="grid gap-4 lg:grid-cols-2">
        {data.map((k) => {
          const total = k.segments.reduce((n, s) => n + s.seconds, 0);
          return (
            <Section key={k.id} title={`${k.name}${k.is_default ? " · default" : ""}`}
              actions={perms.canProgram ? (
                <div className="flex gap-1">
                  <Button size="sm" variant="ghost" onClick={() => setEditing(k)}>Edit</Button>
                  {!k.is_default ? <Button size="sm" variant="ghost" aria-label={`Delete ${k.name}`} onClick={() => void remove(k)}><Trash2 size={14} /></Button> : null}
                </div>
              ) : undefined}>
              {k.provider ? <p className="mb-2 text-xs text-itv-muted">For {k.provider}</p> : null}
              <div className="flex h-7 overflow-hidden rounded border border-itv-border text-[10px]" role="img" aria-label={`Clock of ${formatDuration(total)}`}>
                {k.segments.map((s, i) => (
                  <div key={i} style={{ flexGrow: s.seconds }} title={`${SEGMENT_LABELS[s.kind]} · ${s.seconds}s`}
                    className={`flex min-w-[6px] items-center justify-center truncate px-1 ${s.kind === "program" ? "bg-itv-accent-dim" : s.kind === "ad_break" ? "bg-itv-gold-dim" : "bg-itv-surface"}`}>
                    {s.seconds >= 20 ? SEGMENT_LABELS[s.kind] : ""}
                  </div>
                ))}
              </div>
              <ol className="mt-2 space-y-0.5 text-xs tabular-nums">
                {k.segments.reduce<{ at: number; rows: JSX.Element[] }>((acc, s, i) => {
                  acc.rows.push(<li key={i}>{clockTime(acc.at)}–{clockTime(acc.at + s.seconds)} · {s.label || SEGMENT_LABELS[s.kind]}</li>);
                  acc.at += s.seconds;
                  return acc;
                }, { at: 0, rows: [] }).rows}
              </ol>
              <p className="mt-2 text-xs text-itv-muted">
                ID: {k.ident_title ? `${k.ident_title} (${Math.round(Number(k.ident_seconds))}s)` : "none set — skipped"} · Transition: {k.transition_title ? `${k.transition_title} (${Math.round(Number(k.transition_seconds))}s)` : "none set — skipped"} · {k.block_count} daypart{k.block_count === 1 ? "" : "s"}
              </p>
            </Section>
          );
        })}
      </div>
    </>
  );
}

function ClockForm({ initial, onDone }: { initial: ProgrammingClock | null; onDone: () => void }) {
  const [name, setName] = useState(initial?.name ?? "");
  const [provider, setProvider] = useState(initial?.provider ?? "");
  const [segments, setSegments] = useState<ClockSegment[]>(initial?.segments ?? [
    { kind: "ident", seconds: 5 }, { kind: "program", seconds: 260 }, { kind: "ad_break", seconds: 30 }, { kind: "transition", seconds: 5 },
  ]);
  const [ident, setIdent] = useState(initial?.ident_video_id ?? "");
  const [transition, setTransition] = useState(initial?.transition_video_id ?? "");
  const [isDefault, setIsDefault] = useState(initial?.is_default ?? false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const total = segments.reduce((n, s) => n + (Number(s.seconds) || 0), 0);
  const upd = (i: number, patch: Partial<ClockSegment>) => setSegments((xs) => xs.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    const body = {
      name: name.trim(),
      provider: provider.trim() || null,
      segments: segments.map((s) => ({ kind: s.kind, seconds: Number(s.seconds), ...(s.label?.trim() ? { label: s.label.trim() } : {}) })),
      ident_video_id: ident.trim() || null,
      transition_video_id: transition.trim() || null,
      is_default: isDefault,
    };
    try {
      if (initial) await api.patch(`${FACTORY_API}/clocks/${initial.id}`, body);
      else await api.post(`${FACTORY_API}/clocks`, body);
      onDone();
    } catch (e2) {
      setErr(errMsg(e2));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title={initial ? `Edit ${initial.name}` : "New clock"} className="mb-4">
      <form onSubmit={submit} className="space-y-3">
        <div className="grid gap-3 md:grid-cols-3">
          <div>
            <label className={labelCls} htmlFor="k-name">Name</label>
            <input id="k-name" className={fieldCls} required minLength={2} value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div>
            <label className={labelCls} htmlFor="k-provider">Transportation provider (optional)</label>
            <input id="k-provider" className={fieldCls} value={provider} onChange={(e) => setProvider(e.target.value)} />
          </div>
          <label className="flex items-end gap-2 pb-2 text-sm">
            <input type="checkbox" checked={isDefault} onChange={(e) => setIsDefault(e.target.checked)} /> Default clock
          </label>
        </div>
        <div>
          <p className={labelCls}>Segments · total {formatDuration(total)}</p>
          <div className="space-y-1.5">
            {segments.map((s, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2">
                <select aria-label={`Segment ${i + 1} kind`} className={`${fieldCls} w-40`} value={s.kind} onChange={(e) => upd(i, { kind: e.target.value as SegmentKind })}>
                  {SEGMENT_KINDS.map((k) => <option key={k} value={k}>{SEGMENT_LABELS[k]}</option>)}
                </select>
                <input aria-label={`Segment ${i + 1} seconds`} type="number" min={1} max={3600} className={`${fieldCls} w-24`} value={s.seconds} onChange={(e) => upd(i, { seconds: Number(e.target.value) })} />
                <span className="text-xs text-itv-muted">s</span>
                <input aria-label={`Segment ${i + 1} label`} placeholder="Label (optional)" className={`${fieldCls} w-56`} value={s.label ?? ""} onChange={(e) => upd(i, { label: e.target.value })} />
                <Button type="button" size="sm" variant="ghost" aria-label={`Remove segment ${i + 1}`} disabled={segments.length <= 1} onClick={() => setSegments((xs) => xs.filter((_, j) => j !== i))}><Trash2 size={14} /></Button>
              </div>
            ))}
          </div>
          <Button type="button" size="sm" variant="subtle" className="mt-2" disabled={segments.length >= 20} onClick={() => setSegments((xs) => [...xs, { kind: "program", seconds: 60 }])}><Plus size={14} /> Add segment</Button>
          <p className="mt-1 text-[11px] text-itv-muted">The story hook is the opening of each episode, inside the program segment. Episodes longer than their program segment are not scheduled.</p>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <div>
            <label className={labelCls} htmlFor="k-ident">Network ID video id (ready video)</label>
            <input id="k-ident" className={fieldCls} placeholder="UUID, or leave empty to skip" value={ident} onChange={(e) => setIdent(e.target.value)} />
          </div>
          <div>
            <label className={labelCls} htmlFor="k-trans">Transition video id (ready video)</label>
            <input id="k-trans" className={fieldCls} placeholder="UUID, or leave empty to skip" value={transition} onChange={(e) => setTransition(e.target.value)} />
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button type="submit" size="sm" variant="primary" isLoading={busy}>{initial ? "Save" : "Create"}</Button>
          <Button type="button" size="sm" variant="ghost" onClick={onDone}>Cancel</Button>
          {err ? <ErrorLine>{err}</ErrorLine> : null}
        </div>
      </form>
    </Section>
  );
}

// ───────────────────────── dayparts ─────────────────────────
function Dayparts() {
  const perms = useFactoryMe();
  const { data: channels } = useSWR<LinearChannel[]>(`${FACTORY_API}/programming/channels`, swrFetcher);
  const [channelId, setChannelId] = useState("");
  const cid = channelId || channels?.[0]?.id || "";
  const { data, error, mutate } = useSWR<ProgrammingBlock[]>(cid ? `${FACTORY_API}/blocks?channelId=${cid}` : null, swrFetcher);
  const [editing, setEditing] = useState<ProgrammingBlock | "new" | null>(null);
  const [err, setErr] = useState("");
  const channel = channels?.find((c) => c.id === cid);

  if (channels && !channels.length) return <p className="text-sm text-itv-muted">There are no linear (live) channels yet. Create one under Broadcast → Channels.</p>;
  const remove = async (b: ProgrammingBlock) => {
    if (!confirm(`Delete the daypart “${b.name}”?`)) return;
    setErr("");
    try { await api.delete(`${FACTORY_API}/blocks/${b.id}`); void mutate(); } catch (e) { setErr(errMsg(e)); }
  };
  return (
    <>
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <div>
          <label className={labelCls} htmlFor="d-channel">Linear channel</label>
          <select id="d-channel" className={fieldCls} value={cid} onChange={(e) => setChannelId(e.target.value)}>
            {(channels ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        {channel ? <TimezoneField channel={channel} canEdit={perms.canProgram} /> : null}
        {perms.canProgram && cid ? (
          <Button size="sm" variant="primary" className="ml-auto" onClick={() => setEditing("new")}><Plus size={14} /> New daypart</Button>
        ) : null}
      </div>
      {err ? <div className="mb-3"><ErrorLine>{err}</ErrorLine></div> : null}
      {error ? <ErrorLine>{errMsg(error)}</ErrorLine> : null}
      {editing && cid ? <BlockForm channelId={cid} initial={editing === "new" ? null : editing} onDone={() => { setEditing(null); void mutate(); }} /> : null}
      {!data ? (cid ? <div className="grid place-items-center py-16"><Spinner /></div> : null) : !data.length ? (
        <p className="text-sm text-itv-muted">No dayparts on this channel yet. A daypart picks the collections and clock for a time of day.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-itv-border">
          <table className="w-full min-w-[860px] text-sm">
            <thead className="bg-itv-surface text-left text-[11px] uppercase tracking-wide text-itv-muted">
              <tr>
                <th className="px-3 py-2 font-medium">Daypart</th>
                <th className="px-3 py-2 font-medium">Days</th>
                <th className="px-3 py-2 font-medium">Hours ({channel?.timezone})</th>
                <th className="px-3 py-2 font-medium">Collections (rotation)</th>
                <th className="px-3 py-2 font-medium">Clock</th>
                <th className="px-3 py-2 font-medium">No repeat within</th>
                <th className="px-3 py-2 font-medium">Priority</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-itv-border">
              {data.map((b) => (
                <tr key={b.id} className={b.active ? undefined : "opacity-60"}>
                  <td className="px-3 py-2.5 font-medium">{b.name} {!b.active ? <Badge tone="neutral">Off</Badge> : null}</td>
                  <td className="px-3 py-2.5 text-xs">{b.days_of_week.length === 7 ? "Every day" : b.days_of_week.map((d) => DAY_LABELS[d]).join(", ")}</td>
                  <td className="px-3 py-2.5 tabular-nums">{b.start_time.slice(0, 5) === b.end_time.slice(0, 5) ? "All day" : `${b.start_time.slice(0, 5)}–${b.end_time.slice(0, 5)}`}</td>
                  <td className="px-3 py-2.5 text-xs">{(b.collection_names ?? []).join(" → ")}</td>
                  <td className="px-3 py-2.5 text-xs">{b.clock_name}</td>
                  <td className="px-3 py-2.5 tabular-nums">{b.min_repeat_hours} h</td>
                  <td className="px-3 py-2.5 tabular-nums">{b.priority}</td>
                  <td className="px-3 py-2.5 text-right">
                    {perms.canProgram ? (
                      <div className="flex justify-end gap-1">
                        <Button size="sm" variant="ghost" onClick={() => setEditing(b)}>Edit</Button>
                        <Button size="sm" variant="ghost" aria-label={`Delete ${b.name}`} onClick={() => void remove(b)}><Trash2 size={14} /></Button>
                      </div>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

const TIMEZONES = typeof Intl !== "undefined" && "supportedValuesOf" in Intl
  ? (Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf("timeZone")
  : ["America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles", "UTC"];

function TimezoneField({ channel, canEdit }: { channel: LinearChannel; canEdit: boolean }) {
  const { mutate } = useSWR<LinearChannel[]>(`${FACTORY_API}/programming/channels`, swrFetcher);
  const [err, setErr] = useState("");
  return (
    <div>
      <label className={labelCls} htmlFor="d-tz">Channel time zone</label>
      <select id="d-tz" className={fieldCls} value={channel.timezone} disabled={!canEdit}
        onChange={async (e) => {
          setErr("");
          try { await api.patch(`${FACTORY_API}/programming/channels/${channel.id}`, { timezone: e.target.value }); void mutate(); } catch (e2) { setErr(errMsg(e2)); }
        }}>
        {(TIMEZONES.includes(channel.timezone) ? TIMEZONES : [channel.timezone, ...TIMEZONES]).map((z) => <option key={z} value={z}>{z}</option>)}
      </select>
      {err ? <ErrorLine>{err}</ErrorLine> : null}
    </div>
  );
}

function BlockForm({ channelId, initial, onDone }: { channelId: string; initial: ProgrammingBlock | null; onDone: () => void }) {
  const { data: clocks } = useSWR<ProgrammingClock[]>(`${FACTORY_API}/clocks`, swrFetcher);
  const { data: collections } = useSWR<Collection[]>(`${FACTORY_API}/collections`, swrFetcher);
  const [name, setName] = useState(initial?.name ?? "");
  const [clockId, setClockId] = useState(initial?.clock_id ?? "");
  const [cols, setCols] = useState<string[]>(initial?.collection_ids ?? []);
  const [days, setDays] = useState<number[]>(initial?.days_of_week ?? [0, 1, 2, 3, 4, 5, 6]);
  const [start, setStart] = useState(initial?.start_time.slice(0, 5) ?? "06:00");
  const [end, setEnd] = useState(initial?.end_time.slice(0, 5) ?? "10:00");
  const [priority, setPriority] = useState(initial?.priority ?? 0);
  const [repeat, setRepeat] = useState(initial?.min_repeat_hours ?? 24);
  const [active, setActive] = useState(initial?.active ?? true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const linear = (collections ?? []).filter((c) => c.status === "active" && c.destinations.includes("linear"));
  const clock = clockId || clocks?.find((k) => k.is_default)?.id || "";

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    const body = {
      channel_id: channelId, name: name.trim(), clock_id: clock, collection_ids: cols, days_of_week: days,
      start_time: start, end_time: end, priority: Number(priority), min_repeat_hours: Number(repeat), active,
    };
    try {
      if (initial) await api.patch(`${FACTORY_API}/blocks/${initial.id}`, body);
      else await api.post(`${FACTORY_API}/blocks`, body);
      onDone();
    } catch (e2) {
      setErr(errMsg(e2));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title={initial ? `Edit ${initial.name}` : "New daypart"} className="mb-4">
      <form onSubmit={submit} className="space-y-3">
        <div className="grid gap-3 md:grid-cols-4">
          <div className="md:col-span-2">
            <label className={labelCls} htmlFor="b-name">Name</label>
            <input id="b-name" className={fieldCls} required value={name} onChange={(e) => setName(e.target.value)} placeholder="Morning commute" />
          </div>
          <div>
            <label className={labelCls} htmlFor="b-start">Starts</label>
            <input id="b-start" type="time" className={fieldCls} required value={start} onChange={(e) => setStart(e.target.value)} />
          </div>
          <div>
            <label className={labelCls} htmlFor="b-end">Ends (same as start = all day)</label>
            <input id="b-end" type="time" className={fieldCls} required value={end} onChange={(e) => setEnd(e.target.value)} />
          </div>
        </div>
        <fieldset>
          <legend className={labelCls}>Days</legend>
          <div className="flex flex-wrap gap-3 text-sm">
            {DAY_LABELS.map((d, i) => (
              <label key={d} className="flex items-center gap-1.5">
                <input type="checkbox" checked={days.includes(i)} onChange={(e) => setDays((xs) => (e.target.checked ? [...xs, i].sort() : xs.filter((x) => x !== i)))} /> {d}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className={labelCls}>Collections, in rotation order</legend>
          {linear.length ? (
            <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm">
              {linear.map((c) => (
                <label key={c.id} className="flex items-center gap-1.5">
                  <input type="checkbox" checked={cols.includes(c.id)} onChange={(e) => setCols((xs) => (e.target.checked ? [...xs, c.id] : xs.filter((x) => x !== c.id)))} />
                  {c.name}{cols.includes(c.id) ? <span className="text-xs text-itv-muted">#{cols.indexOf(c.id) + 1}</span> : null}
                </label>
              ))}
            </div>
          ) : <p className="text-xs text-itv-muted">No active collections go to linear channels.</p>}
        </fieldset>
        <div className="grid gap-3 md:grid-cols-4">
          <div>
            <label className={labelCls} htmlFor="b-clock">Clock</label>
            <select id="b-clock" className={fieldCls} value={clock} onChange={(e) => setClockId(e.target.value)} required>
              {(clocks ?? []).map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
            </select>
          </div>
          <div>
            <label className={labelCls} htmlFor="b-repeat">Don’t repeat an episode within (hours)</label>
            <input id="b-repeat" type="number" min={0} max={720} className={fieldCls} value={repeat} onChange={(e) => setRepeat(Number(e.target.value))} />
          </div>
          <div>
            <label className={labelCls} htmlFor="b-prio">Priority (higher wins overlaps)</label>
            <input id="b-prio" type="number" min={-100} max={100} className={fieldCls} value={priority} onChange={(e) => setPriority(Number(e.target.value))} />
          </div>
          <label className="flex items-end gap-2 pb-2 text-sm">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Active
          </label>
        </div>
        <div className="flex items-center gap-2">
          <Button type="submit" size="sm" variant="primary" isLoading={busy} disabled={!cols.length || !days.length || !clock}>{initial ? "Save" : "Create"}</Button>
          <Button type="button" size="sm" variant="ghost" onClick={onDone}>Cancel</Button>
          {err ? <ErrorLine>{err}</ErrorLine> : null}
        </div>
      </form>
    </Section>
  );
}
