"use client";
import { useEffect, useMemo, useRef, useState, type FormEvent, type RefObject } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import useSWR, { useSWRConfig } from "swr";
import { ArrowDown, ArrowUp, Play, Trash2 } from "lucide-react";
import { api, swrFetcher } from "@/lib/api";
import { Badge, Button, ProgressBar, Spinner } from "@/components/ui";
import { ErrorLine, PageHeader, Section } from "@/components/factory/FactoryUI";
import { PublishPanel } from "@/components/factory/PublishPanel";
import {
  FACTORY_API,
  LIVE_RENDER_STATUSES,
  episodeStatusTone,
  errBlockers,
  errMsg,
  fieldCls,
  formatBytes,
  formatDate,
  formatDuration,
  formatTimecode,
  humanize,
  labelCls,
  parseTimecode,
  renderStatusTone,
  safeHref,
  seriesStatusTone,
  useFactoryMe,
  useStableUrl,
  type BrandingTemplate,
  type Clip,
  type EdlVersion,
  type EpisodeDetail,
  type FactoryPermissions,
  type SeriesDetail,
} from "@/lib/factory";

// ─── source player plumbing ───
interface Player {
  /** Current playhead in source seconds, or null when the player isn't ready. */
  current: () => number | null;
  /** Seek to `start` and play until `end`. */
  preview: (start: number, end: number) => void;
}

function usePlayer(ref: RefObject<HTMLVideoElement>, stopAt: { current: number | null }): Player {
  return useMemo(
    () => ({
      current: () => {
        const v = ref.current;
        return v && Number.isFinite(v.currentTime) && v.readyState > 0 ? Math.round(v.currentTime * 10) / 10 : null;
      },
      preview: (start, end) => {
        const v = ref.current;
        if (!v) return;
        stopAt.current = end;
        v.currentTime = start;
        void v.play().catch(() => undefined);
        v.scrollIntoView({ block: "nearest", behavior: "smooth" });
      },
    }),
    [ref, stopAt]
  );
}

const isLive = (e: EpisodeDetail) =>
  e.status === "rendering" || (!!e.latest_render && LIVE_RENDER_STATUSES.includes(e.latest_render.status));

export default function SeriesPage() {
  const params = useParams<{ id: string }>();
  const id = params?.id;
  const perms = useFactoryMe();
  const { data, error, isLoading, mutate } = useSWR<SeriesDetail>(id ? `${FACTORY_API}/series/${id}` : null, swrFetcher, {
    refreshInterval: (d) => (d?.episodes?.some(isLive) ? 3000 : 0),
  });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const stopAt = useRef<number | null>(null);
  const player = usePlayer(videoRef, stopAt);
  const sourceUrl = useStableUrl(data ? `source:${data.id}` : null, data?.source?.preview_url);

  if (isLoading && !data)
    return (
      <div className="grid min-h-[50vh] place-items-center">
        <Spinner />
      </div>
    );
  if (error || !data)
    return (
      <div className="px-6 py-6">
        <ErrorLine>{error ? errMsg(error) : "Series not found"}</ErrorLine>
      </div>
    );

  const refresh = () => void mutate();
  const selected = data.episodes.find((e) => e.id === selectedId) ?? data.episodes[0] ?? null;
  const duration = Number(data.source?.duration_seconds ?? 0);

  return (
    <div className="px-6 py-6">
      <Link href="/admin/factory/production" className="mb-3 inline-block text-xs text-itv-muted hover:text-itv-text">
        ← Production
      </Link>

      <SeriesHeader series={data} perms={perms} onChanged={refresh} />

      {data.rights_blockers?.length ? (
        <div role="alert" className="mb-5 rounded-lg border border-itv-live bg-itv-live-dim px-4 py-3 text-sm text-itv-live">
          <p className="font-medium">Rendering is blocked by rights:</p>
          <ul className="mt-1 list-disc pl-5 text-xs">
            {data.rights_blockers.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
          <Link href={`/admin/factory/library/${data.asset_id}`} className="mt-2 inline-block text-xs underline">
            Fix on the asset’s rights record →
          </Link>
        </div>
      ) : null}

      <PublishPanel seriesId={data.id} perms={perms} />

      <div className="mb-5 grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <Section title={`Source · ${formatTimecode(duration)}`}>
          {sourceUrl ? (
            <video
              ref={videoRef}
              src={sourceUrl}
              controls
              preload="metadata"
              className="aspect-video w-full rounded bg-black"
              onTimeUpdate={(e) => {
                const end = stopAt.current;
                if (end !== null && e.currentTarget.currentTime >= end) {
                  e.currentTarget.pause();
                  stopAt.current = null;
                }
              }}
              onSeeking={(e) => {
                // A manual scrub outside the previewed clip ends the preview.
                const end = stopAt.current;
                if (end !== null && e.currentTarget.currentTime > end) stopAt.current = null;
              }}
            />
          ) : (
            <p className="grid aspect-video w-full place-items-center rounded bg-itv-bg text-sm text-itv-muted">
              The source file has no playable preview.
            </p>
          )}
        </Section>
        <EpisodeList
          series={data}
          selectedId={selected?.id ?? null}
          onSelect={setSelectedId}
          canEdit={perms.canEdit}
          player={player}
          onCreated={(newId) => {
            setSelectedId(newId);
            refresh();
          }}
        />
      </div>

      {selected ? (
        <EpisodeEditor
          key={selected.id}
          series={data}
          episode={selected}
          player={player}
          perms={perms}
          duration={duration}
          onChanged={refresh}
        />
      ) : (
        <p className="py-10 text-center text-sm text-itv-muted">This series has no episodes yet.</p>
      )}
    </div>
  );
}

// ─── header ───
function SeriesHeader({ series, perms, onChanged }: { series: SeriesDetail; perms: FactoryPermissions; onChanged: () => void }) {
  const { data: templates } = useSWR<BrandingTemplate[]>(`${FACTORY_API}/branding`, swrFetcher, { revalidateOnFocus: false });
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(series.title);
  const [logline, setLogline] = useState(series.logline ?? "");
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    if (editing) return;
    setTitle(series.title);
    setLogline(series.logline ?? "");
  }, [series.title, series.logline, editing]);

  const patch = async (what: string, body: Record<string, unknown>) => {
    setBusy(what);
    setErr("");
    try {
      await api.patch(`${FACTORY_API}/series/${series.id}`, body);
      onChanged();
      return true;
    } catch (e) {
      setErr(errMsg(e));
      return false;
    } finally {
      setBusy(null);
    }
  };

  const saveText = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return setErr("Title is required");
    if (await patch("text", { title: title.trim(), logline: logline.trim() || null })) setEditing(false);
  };

  const total = series.episodes.length;
  const approved = series.episodes.filter((e) => e.status === "approved").length;
  const rendered = series.episodes.filter((e) => e.status === "rendered").length;
  // Episodes with an edit that have no render queued, running or completed against it.
  const toRender = series.episodes.filter(
    (e) => e.status !== "approved" && e.current_edl_id !== undefined && e.clips &&
      !(e.latest_render && e.latest_render.edl_id === e.current_edl_id && ["queued", "running", "completed"].includes(e.latest_render.status))
  ).length;
  const allApproved = total > 0 && approved === total;
  const [bulkNote, setBulkNote] = useState("");

  const bulk = async (what: string, path: string) => {
    setBusy(what);
    setErr("");
    setBulkNote("");
    try {
      const res = await api.post(`${FACTORY_API}${path}`, what === "approve-all" ? { approveSeries: true } : undefined);
      const r = res.data?.data as { done: unknown[]; skipped: Array<{ episodeNumber: number; reason: string }>; seriesApproved?: boolean } | undefined;
      const parts = [`${r?.done.length ?? 0} ${what === "render-all" ? "render(s) queued" : "episode(s) approved"}`];
      const skipped = (r?.skipped ?? []).filter((s) => !/Already approved|UP_TO_DATE|Already rendered/.test(s.reason));
      if (skipped.length) parts.push(`skipped: ${skipped.map((s) => `#${s.episodeNumber} ${s.reason}`).join("; ")}`);
      if (r?.seriesApproved) parts.push("series approved");
      setBulkNote(parts.join(" · "));
      onChanged();
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(null);
    }
  };
  const b = series.branding;
  const defaultTpl = templates?.find((t) => t.is_default);

  return (
    <div className="mb-5 rounded-lg border border-itv-border bg-itv-surface p-4">
      {editing ? (
        <form onSubmit={saveText} className="mb-3 space-y-3">
          <label className="block">
            <span className={labelCls}>Title</span>
            <input className={fieldCls} value={title} maxLength={300} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <label className="block">
            <span className={labelCls}>Logline</span>
            <textarea className={fieldCls} rows={2} maxLength={2000} value={logline} onChange={(e) => setLogline(e.target.value)} />
          </label>
          <div className="flex gap-2">
            <Button type="submit" size="sm" isLoading={busy === "text"}>
              Save
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <PageHeader
          title={series.title}
          subtitle={
            <>
              {series.logline ? <span className="block">{series.logline}</span> : null}
              <span className="block text-xs">
                From{" "}
                <Link href={`/admin/factory/library/${series.asset_id}`} className="text-itv-accent hover:underline">
                  {series.asset_title}
                </Link>
                {series.asset_year ? ` (${series.asset_year})` : ""}
                {series.target_episode_seconds ? ` · target ${formatDuration(series.target_episode_seconds)} per episode` : ""}
              </span>
            </>
          }
          actions={
            perms.canEdit ? (
              <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
                Edit title &amp; logline
              </Button>
            ) : null
          }
        />
      )}

      <div className="flex flex-wrap items-end gap-4">
        <div>
          <span className={labelCls}>Status</span>
          {perms.canEdit && series.status !== "approved" ? (
            <select
              className={fieldCls}
              value={series.status}
              disabled={busy === "status"}
              onChange={(e) => void patch("status", { status: e.target.value })}
            >
              {["draft", "in_production", "archived"].map((s) => (
                <option key={s} value={s}>
                  {humanize(s)}
                </option>
              ))}
            </select>
          ) : (
            <Badge tone={seriesStatusTone(series.status)}>{humanize(series.status)}</Badge>
          )}
        </div>
        <div className="min-w-[220px]">
          <span className={labelCls}>Branding template</span>
          {perms.canEdit ? (
            <select
              className={fieldCls}
              value={series.branding_template_id ?? ""}
              disabled={busy === "branding"}
              onChange={(e) => void patch("branding", { branding_template_id: e.target.value || null })}
            >
              <option value="">Network default{defaultTpl ? ` (${defaultTpl.name})` : ""}</option>
              {(templates ?? []).map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                  {t.is_default ? " — default" : ""}
                </option>
              ))}
            </select>
          ) : (
            <p className="text-sm">{b?.name ?? `Network default${defaultTpl ? ` (${defaultTpl.name})` : ""}`}</p>
          )}
        </div>
        {(() => {
          const t = b ?? defaultTpl;
          return t ? (
            <p className="pb-2 text-xs text-itv-muted">
              {t.output_width}×{t.output_height} · intro {Number(t.intro_seconds)}s · outro {Number(t.outro_seconds)}s ·{" "}
              {t.burn_captions ? "burned captions" : "no burned captions"} · {t.normalize_audio ? "loudness normalized" : "audio as-is"}
            </p>
          ) : null;
        })()}
        {perms.canEdit || perms.canApprove ? (
          <div className="ml-auto flex flex-wrap items-start justify-end gap-2 text-right">
            {perms.canEdit && series.status !== "approved" && toRender > 0 ? (
              <Button size="sm" variant="subtle" isLoading={busy === "render-all"} onClick={() => void bulk("render-all", `/series/${series.id}/render-all`)}>
                Render all ({toRender})
              </Button>
            ) : null}
            {perms.canApprove && series.status !== "approved" && rendered > 0 ? (
              <Button size="sm" variant="gold" isLoading={busy === "approve-all"} onClick={() => void bulk("approve-all", `/series/${series.id}/episodes/approve-all`)}>
                Approve all rendered ({rendered})
              </Button>
            ) : null}
            {perms.canApprove ? (
              <div>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={!allApproved || series.status === "approved"}
                  isLoading={busy === "approve"}
                  onClick={() => void patch("approve", { status: "approved" })}
                >
                  {series.status === "approved" ? "Series approved" : "Mark series approved"}
                </Button>
                <p className="mt-1 text-[11px] tabular-nums text-itv-muted">
                  {approved} of {total} episodes approved
                </p>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
      {bulkNote ? <p className="mt-3 text-xs text-itv-muted">{bulkNote}</p> : null}
      {err ? (
        <div className="mt-3">
          <ErrorLine>{err}</ErrorLine>
        </div>
      ) : null}
    </div>
  );
}

// ─── episode list ───
function EpisodeList({
  series,
  selectedId,
  onSelect,
  canEdit,
  player,
  onCreated,
}: {
  series: SeriesDetail;
  selectedId: string | null;
  onSelect: (id: string) => void;
  canEdit: boolean;
  player: Player;
  onCreated: (id: string) => void;
}) {
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const duration = Number(series.source?.duration_seconds ?? 0);
  const target = Number(series.target_episode_seconds ?? 300) || 300;

  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setBusy(true);
    setErr("");
    try {
      const at = player.current() ?? 0;
      const start = duration ? Math.min(at, Math.max(0, duration - 1)) : at;
      const end = duration ? Math.min(duration, start + target) : start + target;
      const res = await api.post(`${FACTORY_API}/series/${series.id}/episodes`, {
        title: title.trim(),
        clips: [{ start: Math.round(start * 10) / 10, end: Math.round(end * 10) / 10 }],
      });
      setTitle("");
      const id = res.data?.data?.id as string | undefined;
      if (id) onCreated(id);
    } catch (e2) {
      setErr(errMsg(e2));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title={`Episodes (${series.episodes.length})`}>
      <ul className="-mx-2 max-h-[420px] space-y-0.5 overflow-y-auto">
        {series.episodes.map((e) => {
          const lr = e.latest_render;
          const active = e.id === selectedId;
          return (
            <li key={e.id}>
              <button
                type="button"
                onClick={() => onSelect(e.id)}
                aria-pressed={active}
                className={`w-full rounded px-2 py-2 text-left hover:bg-itv-surface2 ${active ? "bg-itv-surface2" : ""}`}
              >
                <div className="flex items-start gap-2">
                  <span className="w-6 shrink-0 pt-0.5 text-xs tabular-nums text-itv-muted">{e.episode_number}</span>
                  <div className="min-w-0 flex-1">
                    <p className={`line-clamp-1 text-sm ${active ? "text-itv-accent" : ""}`}>{e.title}</p>
                    <p className="text-[11px] tabular-nums text-itv-muted">
                      {formatTimecode(e.total_seconds)} · {e.clips?.length ?? 0} clip{(e.clips?.length ?? 0) === 1 ? "" : "s"} · v{e.edl_version ?? "—"}
                      {lr && LIVE_RENDER_STATUSES.includes(lr.status) ? ` · render ${lr.progress ?? 0}%` : ""}
                    </p>
                  </div>
                  <Badge tone={episodeStatusTone(e.status)} dot={e.status === "rendering"}>
                    {humanize(e.status)}
                  </Badge>
                </div>
              </button>
            </li>
          );
        })}
      </ul>
      {canEdit ? (
        <form onSubmit={add} className="mt-3 border-t border-itv-border pt-3">
          <span className={labelCls}>New episode</span>
          <div className="flex gap-2">
            <input className={fieldCls} value={title} maxLength={300} onChange={(e) => setTitle(e.target.value)} placeholder="Episode title" />
            <Button type="submit" size="sm" variant="subtle" isLoading={busy} disabled={!title.trim()}>
              Add
            </Button>
          </div>
          <p className="mt-1 text-[11px] text-itv-faint">Starts at the player’s position with one {formatDuration(target)} clip; edit it below.</p>
          {err ? (
            <div className="mt-2">
              <ErrorLine>{err}</ErrorLine>
            </div>
          ) : null}
        </form>
      ) : null}
    </Section>
  );
}

// ─── episode editor ───
function EpisodeEditor({
  series,
  episode,
  player,
  perms,
  duration,
  onChanged,
}: {
  series: SeriesDetail;
  episode: EpisodeDetail;
  player: Player;
  perms: FactoryPermissions;
  duration: number;
  onChanged: () => void;
}) {
  const { mutate } = useSWRConfig();
  const edlsKey = `${FACTORY_API}/episodes/${episode.id}/edls`;
  const changed = () => {
    onChanged();
    void mutate(edlsKey);
  };
  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
      <div className="min-w-0 space-y-5">
        <MetadataForm episode={episode} canEdit={perms.canEdit} onSaved={onChanged} />
        <EdlEditor episode={episode} player={player} duration={duration} canEdit={perms.canEdit} onSaved={changed} />
        <VersionHistory episode={episode} edlsKey={edlsKey} player={player} canEdit={perms.canEdit} onRestored={changed} />
      </div>
      <div className="space-y-5">
        <RenderPanel series={series} episode={episode} canEdit={perms.canEdit} onChanged={onChanged} />
        {perms.canApprove ? (
          <ReviewPanel episode={episode} onChanged={onChanged} />
        ) : episode.review_note ? (
          <Section title="Review">
            <ReviewNote episode={episode} />
          </Section>
        ) : null}
      </div>
    </div>
  );
}

function MetadataForm({ episode, canEdit, onSaved }: { episode: EpisodeDetail; canEdit: boolean; onSaved: () => void }) {
  const init = () => ({ title: episode.title ?? "", synopsis: episode.synopsis ?? "", hook: episode.hook ?? "" });
  const [f, setF] = useState(init);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [saved, setSaved] = useState(false);
  const dirty = f.title !== (episode.title ?? "") || f.synopsis !== (episode.synopsis ?? "") || f.hook !== (episode.hook ?? "");

  // Pick up server changes when there are no local edits.
  useEffect(() => {
    if (!dirty) setF(init());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [episode.title, episode.synopsis, episode.hook]);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!f.title.trim()) return setErr("Title is required");
    setBusy(true);
    setErr("");
    setSaved(false);
    try {
      await api.patch(`${FACTORY_API}/episodes/${episode.id}`, {
        title: f.title.trim(),
        synopsis: f.synopsis.trim() || null,
        hook: f.hook.trim() || null,
      });
      setSaved(true);
      onSaved();
    } catch (e2) {
      setErr(errMsg(e2));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section
      title={`Episode ${episode.episode_number}`}
      actions={
        <Badge tone={episodeStatusTone(episode.status)} dot={episode.status === "rendering"}>
          {humanize(episode.status)}
        </Badge>
      }
    >
      <form onSubmit={save} className="space-y-3">
        <fieldset disabled={!canEdit} className="space-y-3">
          <label className="block">
            <span className={labelCls}>Title</span>
            <input className={fieldCls} maxLength={300} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
          </label>
          <label className="block">
            <span className={labelCls}>Synopsis</span>
            <textarea className={fieldCls} rows={3} maxLength={4000} value={f.synopsis} onChange={(e) => setF({ ...f, synopsis: e.target.value })} />
          </label>
          <label className="block">
            <span className={labelCls}>Hook</span>
            <textarea className={fieldCls} rows={2} maxLength={2000} value={f.hook} onChange={(e) => setF({ ...f, hook: e.target.value })} />
          </label>
        </fieldset>
        <ErrorLine>{err}</ErrorLine>
        {canEdit ? (
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" size="sm" isLoading={busy} disabled={!dirty}>
              Save details
            </Button>
            {saved && !dirty ? <span className="text-xs text-itv-success">Saved.</span> : null}
            {episode.status === "approved" ? (
              <span className="text-[11px] text-itv-warn">Changing an approved episode sends it back for review.</span>
            ) : null}
          </div>
        ) : null}
      </form>
    </Section>
  );
}

// ─── EDL editor ───
interface Row {
  key: number;
  start: string;
  end: string;
  label: string;
}

let rowSeq = 0;
const toRows = (clips: Clip[] | null | undefined): Row[] =>
  (clips ?? []).map((c) => ({ key: ++rowSeq, start: formatTimecode(c.start), end: formatTimecode(c.end), label: c.label ?? "" }));

function EdlEditor({
  episode,
  player,
  duration,
  canEdit,
  onSaved,
}: {
  episode: EpisodeDetail;
  player: Player;
  duration: number;
  canEdit: boolean;
  onSaved: () => void;
}) {
  const [rows, setRows] = useState<Row[]>(() => toRows(episode.clips));
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [dirty, setDirty] = useState(false);
  const locked = episode.status === "rendering";

  // A new version (ours or someone else's) replaces the working copy.
  useEffect(() => {
    setRows(toRows(episode.clips));
    setDirty(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [episode.edl_version]);

  const update = (next: Row[]) => {
    setRows(next);
    setDirty(true);
  };
  const setField = (key: number, field: "start" | "end" | "label", value: string) =>
    update(rows.map((r) => (r.key === key ? { ...r, [field]: value } : r)));
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= rows.length) return;
    const next = [...rows];
    [next[i], next[j]] = [next[j], next[i]];
    update(next);
  };
  const fromPlayer = (key: number, field: "start" | "end") => {
    const t = player.current();
    if (t === null) return setErr("The source player isn’t ready yet.");
    setErr("");
    setField(key, field, formatTimecode(t));
  };
  const addRow = () => {
    const at = player.current();
    const lastEnd = rows.length ? parseTimecode(rows[rows.length - 1].end) : null;
    const start = at ?? lastEnd ?? 0;
    const end = duration ? Math.min(duration, start + 30) : start + 30;
    update([...rows, { key: ++rowSeq, start: formatTimecode(start), end: formatTimecode(end), label: "" }]);
  };

  // Parse + validate locally; the server re-validates and has the final word.
  const parsed = rows.map((r) => {
    const s = parseTimecode(r.start);
    const e = parseTimecode(r.end);
    let issue = "";
    if (s === null) issue = "Start isn’t a valid time";
    else if (e === null) issue = "End isn’t a valid time";
    else if (e <= s) issue = "End must be after start";
    else if (duration && e > duration + 0.05) issue = `End is past the source end (${formatTimecode(duration)})`;
    return { s, e, issue };
  });
  const issues = parsed.filter((p) => p.issue).length;
  const total = parsed.reduce((acc, p) => (p.issue || p.s === null || p.e === null ? acc : acc + (p.e - p.s)), 0);

  const save = async (clipsOverride?: Clip[], noteOverride?: string) => {
    setBusy(true);
    setErr("");
    try {
      const clips: Clip[] =
        clipsOverride ??
        rows.map((r, i) => {
          const c: Clip = { start: parsed[i].s as number, end: parsed[i].e as number };
          if (r.label.trim()) c.label = r.label.trim().slice(0, 200);
          return c;
        });
      const body: Record<string, unknown> = { clips };
      const n = (noteOverride ?? note).trim();
      if (n) body.note = n.slice(0, 1000);
      await api.post(`${FACTORY_API}/episodes/${episode.id}/edl`, body);
      setNote("");
      onSaved();
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section
      title={`Edit decision list · v${episode.edl_version ?? "—"}`}
      actions={<span className="text-xs tabular-nums text-itv-muted">Total {formatTimecode(total)}</span>}
    >
      {locked ? <p className="mb-3 text-xs text-itv-warn">A render is running; cancel it to change the edit.</p> : null}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-xs">
          <thead className="text-left uppercase tracking-wide text-itv-muted">
            <tr>
              <th className="pb-2 pr-2 font-medium">#</th>
              <th className="pb-2 pr-2 font-medium">Start</th>
              <th className="pb-2 pr-2 font-medium">End</th>
              <th className="pb-2 pr-2 font-medium">Length</th>
              <th className="pb-2 pr-2 font-medium">Label</th>
              <th className="pb-2 text-right font-medium">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-itv-border align-top">
            {rows.map((r, i) => {
              const p = parsed[i];
              return (
                <tr key={r.key}>
                  <td className="py-1.5 pr-2 pt-3 tabular-nums text-itv-muted">{i + 1}</td>
                  <td className="py-1.5 pr-2">
                    <div className="flex gap-1">
                      <input
                        className={`${fieldCls} w-24 font-mono`}
                        value={r.start}
                        disabled={!canEdit || locked}
                        aria-label={`Clip ${i + 1} start`}
                        onChange={(e) => setField(r.key, "start", e.target.value)}
                      />
                      {canEdit && !locked ? (
                        <Button size="sm" variant="ghost" title="Set from player" onClick={() => fromPlayer(r.key, "start")}>
                          ⇤ Now
                        </Button>
                      ) : null}
                    </div>
                  </td>
                  <td className="py-1.5 pr-2">
                    <div className="flex gap-1">
                      <input
                        className={`${fieldCls} w-24 font-mono`}
                        value={r.end}
                        disabled={!canEdit || locked}
                        aria-label={`Clip ${i + 1} end`}
                        onChange={(e) => setField(r.key, "end", e.target.value)}
                      />
                      {canEdit && !locked ? (
                        <Button size="sm" variant="ghost" title="Set from player" onClick={() => fromPlayer(r.key, "end")}>
                          Now ⇥
                        </Button>
                      ) : null}
                    </div>
                  </td>
                  <td className="py-1.5 pr-2 pt-3 tabular-nums">
                    {p.issue ? <span className="text-itv-live">{p.issue}</span> : formatTimecode((p.e as number) - (p.s as number))}
                  </td>
                  <td className="py-1.5 pr-2">
                    <input
                      className={fieldCls}
                      value={r.label}
                      maxLength={200}
                      disabled={!canEdit || locked}
                      aria-label={`Clip ${i + 1} label`}
                      onChange={(e) => setField(r.key, "label", e.target.value)}
                    />
                  </td>
                  <td className="py-1.5">
                    <div className="flex justify-end gap-1">
                      <Button
                        size="sm"
                        variant="subtle"
                        aria-label={`Preview clip ${i + 1}`}
                        disabled={!!p.issue}
                        onClick={() => player.preview(p.s as number, p.e as number)}
                      >
                        <Play size={12} aria-hidden />
                      </Button>
                      {canEdit && !locked ? (
                        <>
                          <Button size="sm" variant="ghost" aria-label={`Move clip ${i + 1} up`} disabled={i === 0} onClick={() => move(i, -1)}>
                            <ArrowUp size={12} aria-hidden />
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={`Move clip ${i + 1} down`}
                            disabled={i === rows.length - 1}
                            onClick={() => move(i, 1)}
                          >
                            <ArrowDown size={12} aria-hidden />
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={`Remove clip ${i + 1}`}
                            disabled={rows.length <= 1}
                            onClick={() => update(rows.filter((x) => x.key !== r.key))}
                          >
                            <Trash2 size={12} aria-hidden />
                          </Button>
                        </>
                      ) : null}
                    </div>
                  </td>
                </tr>
              );
            })}
            {!rows.length ? (
              <tr>
                <td colSpan={6} className="py-3 text-itv-muted">
                  No clips.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[11px] text-itv-faint">Times are source time as m:ss.s (or h:mm:ss.s, or plain seconds). Clips play in this order.</p>
      {canEdit && !locked ? (
        <div className="mt-3 space-y-3 border-t border-itv-border pt-3">
          <div className="flex flex-wrap items-end gap-2">
            <Button size="sm" variant="subtle" onClick={addRow} disabled={rows.length >= 60}>
              Add clip
            </Button>
            <label className="min-w-[220px] flex-1">
              <span className={labelCls}>Version note</span>
              <input className={fieldCls} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} placeholder="What changed (optional)" />
            </label>
            <Button size="sm" isLoading={busy} disabled={!dirty || !!issues || !rows.length} onClick={() => void save()}>
              Save new version
            </Button>
            {dirty ? (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setRows(toRows(episode.clips));
                  setDirty(false);
                  setErr("");
                }}
              >
                Discard changes
              </Button>
            ) : null}
          </div>
          {episode.status !== "draft" && dirty ? (
            <p className="text-[11px] text-itv-warn">Saving a new version resets this episode to draft; it will need a new render and review.</p>
          ) : null}
        </div>
      ) : null}
      {err ? (
        <div className="mt-2">
          <ErrorLine>{err}</ErrorLine>
        </div>
      ) : null}
    </Section>
  );
}

// ─── version history ───
function VersionHistory({
  episode,
  edlsKey,
  player,
  canEdit,
  onRestored,
}: {
  episode: EpisodeDetail;
  edlsKey: string;
  player: Player;
  canEdit: boolean;
  onRestored: () => void;
}) {
  const { data, error } = useSWR<EdlVersion[]>(edlsKey, swrFetcher);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState("");

  const restore = async (v: EdlVersion) => {
    if (!confirm(`Restore version ${v.version}? This saves its clips as a new version.`)) return;
    setBusy(v.id);
    setErr("");
    try {
      const clips = (v.clips ?? []).map((c) => {
        const out: Clip = { start: Number(c.start), end: Number(c.end) };
        if (c.label) out.label = c.label;
        return out;
      });
      await api.post(`${FACTORY_API}/episodes/${episode.id}/edl`, { clips, note: `Restored from v${v.version}` });
      onRestored();
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Section title={`Version history${data ? ` (${data.length})` : ""}`}>
      {error ? <ErrorLine>{errMsg(error)}</ErrorLine> : null}
      <ErrorLine>{err}</ErrorLine>
      {!data && !error ? (
        <div className="grid place-items-center py-4">
          <Spinner />
        </div>
      ) : (
        <ul className="divide-y divide-itv-border text-xs">
          {(data ?? []).map((v) => {
            const current = v.version === episode.edl_version;
            const first = v.clips?.[0];
            return (
              <li key={v.id} className="flex flex-wrap items-center gap-2 py-2">
                <span className="w-8 font-medium tabular-nums">v{v.version}</span>
                {current ? <Badge tone="accent">Current</Badge> : null}
                <span className="tabular-nums">{formatTimecode(v.total_seconds)}</span>
                <span className="text-itv-muted">
                  {v.clips?.length ?? 0} clip{(v.clips?.length ?? 0) === 1 ? "" : "s"} · {humanize(v.source)}
                </span>
                {v.note ? <span className="text-itv-text">“{v.note}”</span> : null}
                <span className="text-itv-muted">
                  {v.created_by_email ?? "system"} · {formatDate(v.created_at, true)}
                </span>
                <div className="ml-auto flex gap-1">
                  {first ? (
                    <Button size="sm" variant="ghost" onClick={() => player.preview(Number(first.start), Number(first.end))}>
                      Preview first clip
                    </Button>
                  ) : null}
                  {canEdit && !current ? (
                    <Button
                      size="sm"
                      variant="subtle"
                      isLoading={busy === v.id}
                      disabled={!!busy || episode.status === "rendering"}
                      onClick={() => void restore(v)}
                    >
                      Restore
                    </Button>
                  ) : null}
                </div>
              </li>
            );
          })}
          {data && !data.length ? <li className="py-2 text-itv-muted">No versions.</li> : null}
        </ul>
      )}
    </Section>
  );
}

// ─── render ───
function useVttBlob(url: string | undefined): string | undefined {
  // The track is fetched and re-served as a same-origin blob so the <video>
  // doesn't need crossOrigin (which would break playback without media CORS).
  const [blobUrl, setBlobUrl] = useState<string | undefined>();
  useEffect(() => {
    setBlobUrl(undefined);
    if (!url) return;
    let revoked = false;
    let made: string | undefined;
    fetch(url)
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
      .then((text) => {
        if (revoked || !text.trimStart().startsWith("WEBVTT")) return;
        made = URL.createObjectURL(new Blob([text], { type: "text/vtt" }));
        setBlobUrl(made);
      })
      .catch(() => undefined);
    return () => {
      revoked = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [url]);
  return blobUrl;
}

function RenderPanel({
  series,
  episode,
  canEdit,
  onChanged,
}: {
  series: SeriesDetail;
  episode: EpisodeDetail;
  canEdit: boolean;
  onChanged: () => void;
}) {
  const lr = episode.latest_render;
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const [blockers, setBlockers] = useState<string[]>([]);
  const outUrl = useStableUrl(lr ? `out:${lr.id}` : null, lr?.status === "completed" ? lr.preview_url : null);
  const srtUrl = useStableUrl(lr ? `srt:${lr.id}` : null, lr?.status === "completed" ? lr.srt_url : null);
  const vttUrl = useStableUrl(lr ? `vtt:${lr.id}` : null, lr?.status === "completed" ? lr.vtt_url : null);
  const vttBlob = useVttBlob(vttUrl);

  const live = !!lr && LIVE_RENDER_STATUSES.includes(lr.status);
  const outdated = !!lr && lr.status === "completed" && !!lr.edl_id && !!episode.current_edl_id && lr.edl_id !== episode.current_edl_id;
  const rightsBlocked = (series.rights_blockers?.length ?? 0) > 0;

  const act = async (what: "render" | "cancel" | "retry") => {
    if (what === "cancel" && !confirm("Cancel this render?")) return;
    setBusy(what);
    setErr("");
    setBlockers([]);
    try {
      if (what === "render") await api.post(`${FACTORY_API}/episodes/${episode.id}/render`);
      else if (lr) await api.post(`${FACTORY_API}/renders/${lr.id}/${what}`);
      onChanged();
    } catch (e) {
      setErr(errMsg(e));
      setBlockers(errBlockers(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Section title="Render">
      {lr ? (
        <div className="mb-3 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={renderStatusTone(lr.status)} dot={lr.status === "running"}>
              {humanize(lr.status)}
            </Badge>
            {lr.finished_at ? <span className="text-xs text-itv-muted">{formatDate(lr.finished_at, true)}</span> : null}
            {outdated ? <Badge tone="warn">Older edit</Badge> : null}
          </div>
          {live ? (
            <div>
              <ProgressBar value={Number(lr.progress ?? 0)} label="Render progress" />
              <p className="mt-1 text-xs tabular-nums text-itv-muted">{Number(lr.progress ?? 0)}% · refreshing every 3 seconds</p>
            </div>
          ) : null}
          {lr.error ? <p className="text-xs text-itv-live">{lr.error}</p> : null}
          {lr.warnings?.length ? (
            <ul className="list-disc space-y-0.5 pl-5 text-[11px] text-itv-warn">
              {lr.warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          ) : null}
          {outdated ? <p className="text-[11px] text-itv-warn">This render was made from an earlier edit. Render again before review.</p> : null}
        </div>
      ) : (
        <p className="mb-3 text-sm text-itv-muted">Not rendered yet.</p>
      )}

      {lr?.status === "completed" ? (
        <div className="mb-3 space-y-2">
          {outUrl ? (
            <video key={outUrl} src={outUrl} controls preload="metadata" className="aspect-video w-full rounded bg-black">
              {vttBlob ? <track kind="captions" src={vttBlob} srcLang="en" label="Captions" default /> : null}
            </video>
          ) : (
            <p className="text-xs text-itv-muted">No playable output.</p>
          )}
          <p className="text-xs tabular-nums text-itv-muted">
            {formatTimecode(lr.out_duration)} · {formatBytes(lr.out_size)}
          </p>
          <div className="flex flex-wrap gap-3 text-xs">
            {[
              { label: "MP4", href: outUrl },
              { label: "SRT", href: srtUrl },
              { label: "VTT", href: vttUrl },
            ].map((d) =>
              safeHref(d.href) ? (
                <a key={d.label} href={safeHref(d.href)} target="_blank" rel="noopener noreferrer" download className="text-itv-accent hover:underline">
                  Download {d.label} ↓
                </a>
              ) : null
            )}
          </div>
        </div>
      ) : null}

      {canEdit ? (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="gold"
              isLoading={busy === "render"}
              disabled={live || episode.status === "rendering" || rightsBlocked || !episode.edl_version || !!busy}
              onClick={() => void act("render")}
            >
              {lr ? "Render again" : "Render episode"}
            </Button>
            {lr && live ? (
              <Button size="sm" variant="ghost" isLoading={busy === "cancel"} disabled={!!busy} onClick={() => void act("cancel")}>
                Cancel
              </Button>
            ) : null}
            {lr && (lr.status === "failed" || lr.status === "cancelled") ? (
              <Button size="sm" variant="subtle" isLoading={busy === "retry"} disabled={!!busy || rightsBlocked} onClick={() => void act("retry")}>
                Retry
              </Button>
            ) : null}
          </div>
          {rightsBlocked ? <p className="text-[11px] text-itv-live">Rights blockers above must be cleared before rendering.</p> : null}
        </div>
      ) : null}
      {err ? (
        <div className="mt-3 space-y-1">
          <ErrorLine>{err}</ErrorLine>
          {blockers.length ? (
            <ul className="list-disc pl-5 text-xs text-itv-live">
              {blockers.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </Section>
  );
}

// ─── review ───
function ReviewNote({ episode }: { episode: EpisodeDetail }) {
  if (!episode.review_note && !episode.reviewed_at) return null;
  return (
    <div className="rounded-md border border-itv-border bg-itv-bg px-3 py-2 text-xs">
      <p className="text-itv-muted">
        {episode.status === "rejected" ? "Rejected" : episode.status === "approved" ? "Approved" : "Reviewed"}
        {episode.reviewed_at ? ` ${formatDate(episode.reviewed_at, true)}` : ""}
      </p>
      {episode.review_note ? <p className="mt-1 whitespace-pre-wrap text-itv-text">{episode.review_note}</p> : null}
    </div>
  );
}

function ReviewPanel({ episode, onChanged }: { episode: EpisodeDetail; onChanged: () => void }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const [blockers, setBlockers] = useState<string[]>([]);
  const lr = episode.latest_render;
  const outdated = !!lr && !!lr.edl_id && !!episode.current_edl_id && lr.edl_id !== episode.current_edl_id;
  const canApproveNow = episode.status === "rendered" && lr?.status === "completed" && !outdated;

  const review = async (action: "approve" | "reject") => {
    if (action === "reject" && !note.trim()) return setErr("Write a note explaining what needs to change.");
    setBusy(action);
    setErr("");
    setBlockers([]);
    try {
      const body: Record<string, unknown> = { action };
      if (note.trim()) body.note = note.trim().slice(0, 4000);
      await api.post(`${FACTORY_API}/episodes/${episode.id}/review`, body);
      setNote("");
      onChanged();
    } catch (e) {
      setErr(errMsg(e));
      setBlockers(errBlockers(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Section title="Review">
      <div className="space-y-3">
        <ReviewNote episode={episode} />
        {!canApproveNow && episode.status !== "approved" ? (
          <p className="text-[11px] text-itv-muted">
            {episode.status === "rendering"
              ? "Approval opens when the render finishes."
              : outdated
                ? "The latest render doesn’t match the current edit; render again to approve."
                : episode.status === "rendered"
                  ? "Waiting for a completed render."
                  : "Render this episode to approve it. You can still reject with a note."}
          </p>
        ) : null}
        <label className="block">
          <span className={labelCls}>Note {episode.status === "approved" ? "" : "(required to reject)"}</span>
          <textarea className={fieldCls} rows={3} maxLength={4000} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        <div className="flex gap-2">
          <Button size="sm" variant="primary" isLoading={busy === "approve"} disabled={!canApproveNow || !!busy} onClick={() => void review("approve")}>
            Approve
          </Button>
          <Button size="sm" variant="live" isLoading={busy === "reject"} disabled={!!busy || episode.status === "rendering"} onClick={() => void review("reject")}>
            Reject
          </Button>
        </div>
        {err ? (
          <div className="space-y-1">
            <ErrorLine>{err}</ErrorLine>
            {blockers.length ? (
              <ul className="list-disc pl-5 text-xs text-itv-live">
                {blockers.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </div>
    </Section>
  );
}
