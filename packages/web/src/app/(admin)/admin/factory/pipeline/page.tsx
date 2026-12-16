"use client";
import { useState } from "react";
import Link from "next/link";
import useSWR from "swr";
import { api, swrFetcher } from "@/lib/api";
import { Badge, Button, Spinner, Tabs } from "@/components/ui";
import { ErrorLine, PageHeader, Section } from "@/components/factory/FactoryUI";
import {
  FACTORY_API,
  RATINGS,
  errMsg,
  fieldCls,
  formatDate,
  formatDuration,
  humanize,
  labelCls,
  rightsLabel,
  rightsTone,
  useFactoryMe,
  type Collection,
  type Tone,
} from "@/lib/factory";

interface RunRow {
  id: string;
  asset_id: string;
  asset_title: string;
  asset_year: number | null;
  status: string;
  step: string;
  options: Record<string, unknown>;
  series_id: string | null;
  series_title: string | null;
  error: string | null;
  ticks: number;
  created_at: string;
  updated_at: string;
  finished_at: string | null;
  created_by_email: string | null;
  episode_count: number;
  rendered_count: number;
  approved_count: number;
  live_count: number;
  transcoding_count: number;
  rights_status: string | null;
}

interface RunDetail {
  id: string;
  log: Array<{ at: string; step: string; message: string }>;
}

interface AssetOption {
  id: string;
  title: string;
  release_year: number | null;
  runtime_seconds: number | null;
  status: string;
  rights_status: string;
}

const STEPS = ["acquire", "analyze", "plan", "series", "render", "approve", "publish", "done"];
const LIVE = ["queued", "running", "waiting_rights"];
const FILTERS = [
  { value: "", label: "All" },
  { value: "running", label: "Running" },
  { value: "waiting_rights", label: "Waiting for rights" },
  { value: "failed", label: "Failed" },
  { value: "done", label: "Done" },
];
const STATUS_TONES: Record<string, Tone> = { queued: "neutral", running: "accent", waiting_rights: "gold", done: "success", failed: "warn", cancelled: "neutral" };

/**
 * Batch pipeline: put acquired assets through analyze → plan → series →
 * render → approve → publish without clicking through each step. A run never
 * approves rights: with rights not yet approved it waits at "render" until a
 * copyright reviewer approves the asset, then carries on by itself.
 */
export default function PipelinePage() {
  const perms = useFactoryMe();
  const [status, setStatus] = useState("");
  const { data, error, isLoading, mutate } = useSWR<RunRow[]>(`${FACTORY_API}/pipeline/runs${status ? `?status=${status}` : ""}`, swrFetcher, {
    refreshInterval: (d) => (d?.some((r) => LIVE.includes(r.status)) ? 5000 : 30_000),
    shouldRetryOnError: false,
  });
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState("");

  const act = async (run: RunRow, action: "cancel" | "resume") => {
    setBusy(`${action}:${run.id}`);
    setActionErr("");
    try {
      await api.post(`${FACTORY_API}/pipeline/runs/${run.id}/${action}`);
      await mutate();
    } catch (e) {
      setActionErr(errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="px-6 py-6">
      <PageHeader
        title="Batch Pipeline"
        subtitle="Run acquired films through analysis, planning, rendering, approval and publishing unattended. Rights are never approved here: a run waits until a copyright reviewer clears the asset."
        actions={
          <Link href="/admin/factory/production" className="text-xs text-itv-accent hover:underline">
            Production →
          </Link>
        }
      />
      {perms.canApprove ? <StartForm onStarted={() => void mutate()} /> : null}
      <Tabs items={FILTERS} value={status} onChange={setStatus} className="mb-4" />
      {error ? <ErrorLine>{errMsg(error)}</ErrorLine> : null}
      {actionErr ? <div className="mb-3"><ErrorLine>{actionErr}</ErrorLine></div> : null}
      {isLoading && !data ? (
        <div className="py-10 text-center"><Spinner /></div>
      ) : !data?.length ? (
        <p className="py-10 text-center text-sm text-itv-muted">No pipeline runs{status ? ` with status ${humanize(status)}` : ""} yet.</p>
      ) : (
        <div className="space-y-2">
          {data.map((r) => (
            <RunCard
              key={r.id}
              run={r}
              open={open === r.id}
              onToggle={() => setOpen(open === r.id ? null : r.id)}
              canAct={perms.canApprove}
              busy={busy}
              onAct={act}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function RunCard({ run, open, onToggle, canAct, busy, onAct }: {
  run: RunRow; open: boolean; onToggle: () => void; canAct: boolean; busy: string | null;
  onAct: (run: RunRow, action: "cancel" | "resume") => Promise<void>;
}) {
  const { data: detail } = useSWR<RunDetail>(open ? `${FACTORY_API}/pipeline/runs/${run.id}` : null, swrFetcher, {
    refreshInterval: LIVE.includes(run.status) ? 5000 : 0,
  });
  const stepIdx = STEPS.indexOf(run.step);
  const live = LIVE.includes(run.status);
  const opts = run.options ?? {};
  return (
    <div className="rounded-lg border border-itv-border bg-itv-surface">
      <button type="button" onClick={onToggle} className="flex w-full flex-wrap items-center gap-3 px-4 py-3 text-left">
        <Badge tone={STATUS_TONES[run.status] ?? "neutral"}>{humanize(run.status)}</Badge>
        <span className="font-medium">
          {run.asset_title}
          {run.asset_year ? <span className="text-itv-muted"> ({run.asset_year})</span> : null}
        </span>
        <span className="text-xs text-itv-muted">
          step {stepIdx + 1}/{STEPS.length}: {humanize(run.step)}
          {run.episode_count ? ` · ${run.rendered_count}/${run.episode_count} rendered · ${run.approved_count} approved` : ""}
          {run.live_count || run.transcoding_count ? ` · ${run.live_count} live${run.transcoding_count ? `, ${run.transcoding_count} transcoding` : ""}` : ""}
        </span>
        <span className="ml-auto flex items-center gap-2 text-xs text-itv-muted">
          {run.rights_status ? <Badge tone={rightsTone(run.rights_status)}>{rightsLabel(run.rights_status)}</Badge> : null}
          {formatDate(run.updated_at, true)}
        </span>
      </button>
      <div className="flex gap-1 px-4 pb-3">
        {STEPS.map((s, i) => (
          <span
            key={s}
            title={humanize(s)}
            className={`h-1.5 flex-1 rounded ${i < stepIdx || run.status === "done" ? "bg-itv-accent" : i === stepIdx && live ? "bg-itv-gold" : i === stepIdx && run.status === "failed" ? "bg-red-500" : "bg-itv-border"}`}
          />
        ))}
      </div>
      {run.error ? <div className="px-4 pb-3"><ErrorLine>{run.error}</ErrorLine></div> : null}
      {run.status === "waiting_rights" ? (
        <p className="px-4 pb-3 text-xs text-itv-muted">
          Waiting for a copyright reviewer to approve the asset under{" "}
          <Link href={`/admin/factory/rights/${run.asset_id}`} className="text-itv-accent hover:underline">Copyright &amp; Rights</Link>. The run continues on approval.
        </p>
      ) : null}
      {open ? (
        <div className="border-t border-itv-border px-4 py-3 text-sm">
          <div className="mb-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-itv-muted">
            <span>target {formatDuration(Number(opts.targetEpisodeSeconds ?? 0))} per episode</span>
            <span>planner {String(opts.planner ?? "auto")}</span>
            <span>{opts.transcribe ? "with transcript" : "no transcript"}</span>
            <span>{opts.reviewBeforeApproval ? "stops after rendering for review" : "approves and publishes"}</span>
            {run.created_by_email ? <span>started by {run.created_by_email}</span> : null}
            {run.series_id ? (
              <Link href={`/admin/factory/production/${run.series_id}`} className="text-itv-accent hover:underline">
                Series: {run.series_title ?? "open"} →
              </Link>
            ) : null}
            <Link href={`/admin/factory/library/${run.asset_id}`} className="text-itv-accent hover:underline">Asset →</Link>
          </div>
          <ol className="space-y-1 text-xs">
            {(detail?.log ?? []).map((l, i) => (
              <li key={i} className="flex gap-3">
                <span className="w-32 shrink-0 tabular-nums text-itv-muted">{formatDate(l.at, true)}</span>
                <span className="w-16 shrink-0 text-itv-muted">{humanize(l.step)}</span>
                <span>{l.message}</span>
              </li>
            ))}
            {detail && !detail.log.length ? <li className="text-itv-muted">No log yet.</li> : null}
          </ol>
          {canAct && live ? (
            <div className="mt-3 flex gap-2">
              {run.status === "waiting_rights" || run.status === "queued" ? (
                <Button size="sm" variant="subtle" isLoading={busy === `resume:${run.id}`} onClick={() => void onAct(run, "resume")}>
                  Check again now
                </Button>
              ) : null}
              <Button size="sm" variant="ghost" isLoading={busy === `cancel:${run.id}`} onClick={() => void onAct(run, "cancel")}>
                Cancel run
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function StartForm({ onStarted }: { onStarted: () => void }) {
  const [q, setQ] = useState("");
  const qs = new URLSearchParams({ page: "1", limit: "60", rights: "approved" });
  if (q) qs.set("q", q);
  const { data: assets } = useSWR<{ items: AssetOption[]; total: number }>(`${FACTORY_API}/assets?${qs.toString()}`, swrFetcher, { keepPreviousData: true });
  const { data: collections } = useSWR<Collection[]>(`${FACTORY_API}/collections`, swrFetcher);
  const [picked, setPicked] = useState<string[]>([]);
  const [collectionId, setCollectionId] = useState("");
  const [target, setTarget] = useState(240);
  const [planner, setPlanner] = useState("auto");
  const [transcribe, setTranscribe] = useState(false);
  const [rating, setRating] = useState("");
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [result, setResult] = useState<string[]>([]);

  const active = (collections ?? []).filter((c) => c.status === "active");
  const chosen = active.find((c) => c.id === collectionId);
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  const start = async () => {
    setBusy(true);
    setErr("");
    setResult([]);
    try {
      const res = await api.post(`${FACTORY_API}/pipeline/runs`, {
        assetIds: picked,
        options: {
          targetEpisodeSeconds: target, planner, transcribe, collectionId: collectionId || null,
          rating: rating || null, reviewBeforeApproval: review,
        },
      });
      const results = (res.data?.data?.results ?? []) as Array<{ assetId: string; runId?: string; created?: boolean; error?: string }>;
      setResult(results.map((r) => {
        const a = assets?.items.find((x) => x.id === r.assetId);
        return `${a?.title ?? r.assetId}: ${r.error ?? (r.created ? "run started" : "already running")}`;
      }));
      setPicked([]);
      onStarted();
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title="Start runs" className="mb-5">
      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <div>
          <input className={`${fieldCls} mb-2`} placeholder="Search acquired assets with approved rights…" value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="max-h-64 overflow-y-auto rounded border border-itv-border">
            {(assets?.items ?? []).map((a) => (
              <label key={a.id} className="flex cursor-pointer items-center gap-3 border-b border-itv-border px-3 py-2 text-sm last:border-b-0 hover:bg-itv-bg/40">
                <input type="checkbox" checked={picked.includes(a.id)} onChange={() => toggle(a.id)} />
                <span className="flex-1">
                  {a.title}
                  {a.release_year ? <span className="text-itv-muted"> ({a.release_year})</span> : null}
                </span>
                <span className="text-xs text-itv-muted">{a.runtime_seconds ? formatDuration(a.runtime_seconds) : ""}</span>
                <Badge tone={a.status === "acquired" ? "success" : "neutral"}>{humanize(a.status)}</Badge>
              </label>
            ))}
            {assets && !assets.items.length ? <p className="p-3 text-xs text-itv-muted">No assets match.</p> : null}
          </div>
          <p className="mt-1 text-[11px] text-itv-muted">
            An asset still downloading is fine: the run waits for the file. {picked.length} selected.
          </p>
        </div>
        <div className="space-y-3">
          <label className="block">
            <span className={labelCls}>Publish into collection</span>
            <select className={fieldCls} value={collectionId} onChange={(e) => setCollectionId(e.target.value)}>
              <option value="">— choose —</option>
              {active.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.transit_category ? ` · ${humanize(c.transit_category)}` : " · NO CATEGORY"}
                </option>
              ))}
            </select>
            {chosen && !chosen.transit_category ? (
              <span className="mt-1 block text-[11px] text-itv-gold">This collection has no Transit category; publishing will be refused. Set one under Programming.</span>
            ) : null}
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className={labelCls}>Target seconds / episode</span>
              <input type="number" min={30} max={1800} className={fieldCls} value={target} onChange={(e) => setTarget(Number(e.target.value))} />
            </label>
            <label className="block">
              <span className={labelCls}>Planner</span>
              <select className={fieldCls} value={planner} onChange={(e) => setPlanner(e.target.value)}>
                <option value="auto">Auto (AI if transcript)</option>
                <option value="heuristic">Heuristic (scene cuts)</option>
                <option value="anthropic">AI only</option>
              </select>
            </label>
            <label className="block">
              <span className={labelCls}>Rating</span>
              <select className={fieldCls} value={rating} onChange={(e) => setRating(e.target.value)}>
                <option value="">G (default)</option>
                {RATINGS.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </label>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={transcribe} onChange={(e) => setTranscribe(e.target.checked)} />
            Transcribe (whisper; slow on the current box)
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={review} onChange={(e) => setReview(e.target.checked)} />
            Stop after rendering for human review
          </label>
          <Button variant="primary" disabled={!picked.length || (!review && !collectionId)} isLoading={busy} onClick={() => void start()}>
            Start {picked.length || ""} run{picked.length === 1 ? "" : "s"}
          </Button>
          {err ? <ErrorLine>{err}</ErrorLine> : null}
          {result.length ? (
            <ul className="space-y-0.5 text-xs text-itv-muted">
              {result.map((r, i) => <li key={i}>{r}</li>)}
            </ul>
          ) : null}
        </div>
      </div>
    </Section>
  );
}
