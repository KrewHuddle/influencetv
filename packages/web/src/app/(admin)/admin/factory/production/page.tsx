"use client";
import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import useSWR from "swr";
import { api, swrFetcher } from "@/lib/api";
import { Badge, Button, ProgressBar, Spinner, Tabs } from "@/components/ui";
import { ErrorLine, Kpi, PageHeader, Section, Thumb } from "@/components/factory/FactoryUI";
import {
  FACTORY_API,
  LIVE_ANALYSIS_STATUSES,
  SERIES_STATUSES,
  analysisStatusTone,
  errBlockers,
  errMsg,
  fieldCls,
  formatCents,
  formatDate,
  formatDuration,
  formatTimecode,
  humanize,
  labelCls,
  rightsLabel,
  rightsTone,
  seriesStatusTone,
  useFactoryMe,
  type AnalysisDetail,
  type AnalysisRow,
  type PlanRow,
  type ProductionCapabilities,
  type ProductionSummary,
  type SeriesRow,
} from "@/lib/factory";

interface AssetOption {
  id: string;
  title: string;
  release_year: number | null;
  runtime_seconds: number | null;
  thumbnail_url: string | null;
  status: string;
  rights_status: string;
}

const sum = (m: Record<string, number> | undefined, keys?: string[]) =>
  Object.entries(m ?? {}).reduce((acc, [k, v]) => (keys && !keys.includes(k) ? acc : acc + Number(v || 0)), 0);

export default function ProductionPage() {
  const { data: summary, error: summaryErr } = useSWR<ProductionSummary>(`${FACTORY_API}/production/summary`, swrFetcher, {
    refreshInterval: 10_000,
  });
  const [assetId, setAssetId] = useState<string | null>(null);

  const renders = summary?.renders;
  const episodes = summary?.episodes;
  return (
    <div className="px-6 py-6">
      <PageHeader
        title="Production"
        subtitle="Turn acquired, rights-cleared assets into micro-series: analyze the source, plan episodes, edit, render and review."
        actions={
          <Link href="/admin/factory/renders" className="text-xs text-itv-accent hover:underline">
            Render queue →
          </Link>
        }
      />
      {summaryErr ? <ErrorLine>{errMsg(summaryErr)}</ErrorLine> : null}
      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Kpi label="Series" value={summary ? sum(summary.series) : "—"} sub={summary ? `${summary.series.approved ?? 0} approved` : undefined} />
        <Kpi
          label="Episodes"
          value={summary ? sum(episodes) : "—"}
          sub={summary ? `${episodes?.approved ?? 0} approved · ${episodes?.rendered ?? 0} awaiting review` : undefined}
          tone={episodes?.rendered ? "gold" : undefined}
        />
        <Kpi label="Rejected episodes" value={summary ? episodes?.rejected ?? 0 : "—"} tone={episodes?.rejected ? "warn" : undefined} />
        <Kpi
          label="Renders live"
          value={summary ? sum(renders, ["queued", "running"]) : "—"}
          sub={summary ? `${renders?.running ?? 0} running · ${renders?.queued ?? 0} queued` : undefined}
        />
        <Kpi label="Renders failed" value={summary ? renders?.failed ?? 0 : "—"} tone={renders?.failed ? "live" : undefined} />
        <Kpi
          label="Analyses live"
          value={summary ? sum(summary.analyses, LIVE_ANALYSIS_STATUSES) : "—"}
          sub={summary ? `${summary.analyses.completed ?? 0} completed · ${summary.analyses.failed ?? 0} failed` : undefined}
        />
      </div>

      <CapabilitiesStrip />

      <div className="mt-5 grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-5">
          <AssetPicker selected={assetId} onSelect={setAssetId} />
          {assetId ? <AnalysisPanel key={assetId} assetId={assetId} /> : null}
        </div>
        <div className="min-w-0">
          <SeriesList />
        </div>
      </div>
    </div>
  );
}

// ─── capabilities ───
function CapabilitiesStrip() {
  const { data, error } = useSWR<ProductionCapabilities>(`${FACTORY_API}/production/capabilities`, swrFetcher, {
    revalidateOnFocus: false,
  });
  if (error) return <ErrorLine>{errMsg(error)}</ErrorLine>;
  if (!data)
    return (
      <div className="rounded-lg border border-itv-border bg-itv-surface px-4 py-3 text-xs text-itv-muted">Checking production tools…</div>
    );
  const ff = data.ffmpeg;
  const warnings: string[] = [];
  if (!ff) warnings.push("FFmpeg was not found on the server: analysis and rendering will fail.");
  else {
    if (!ff.drawtext) warnings.push("FFmpeg has no drawtext filter: intro/outro title cards can't be drawn.");
    if (!ff.subtitles) warnings.push("FFmpeg has no subtitles filter: captions can't be burned in (SRT/VTT files are still written).");
    if (!ff.scdet) warnings.push("FFmpeg has no scdet filter: scene detection is unavailable.");
    if (!ff.silencedetect) warnings.push("FFmpeg has no silencedetect filter: pause detection is unavailable.");
    if (!ff.loudnorm) warnings.push("FFmpeg has no loudnorm filter: audio normalization is skipped.");
  }
  if (!data.whisper.available) warnings.push(`Transcription unavailable: ${data.whisper.reason ?? "Whisper is not configured"}.`);
  if (!data.ai.enabled)
    warnings.push(
      data.ai.priced
        ? "AI episode planning is off: plans fall back to the scene/pause heuristic."
        : "AI episode planning is off (no pricing configured for the model): plans fall back to the scene/pause heuristic."
    );

  const budget = Number(data.ai.budgetCents || 0);
  const spent = Number(data.ai.spentCents || 0);
  const pct = budget > 0 ? (spent / budget) * 100 : 0;
  const chip = (ok: boolean, label: string) => <Badge tone={ok ? "success" : "warn"}>{label}</Badge>;

  return (
    <div className="rounded-lg border border-itv-border bg-itv-surface p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-1 text-[10px] font-medium uppercase tracking-wider text-itv-muted">Tools</span>
        {chip(!!ff, "FFmpeg")}
        {ff ? (
          <>
            {chip(ff.drawtext, "drawtext")}
            {chip(ff.subtitles, "subtitles")}
            {chip(ff.scdet, "scdet")}
            {chip(ff.silencedetect, "silencedetect")}
            {chip(ff.loudnorm, "loudnorm")}
          </>
        ) : null}
        {chip(data.whisper.available, data.whisper.model ? `Whisper (${data.whisper.model})` : "Whisper")}
        {chip(data.ai.enabled, data.ai.model ? `AI: ${data.ai.model}${data.ai.effort ? ` · ${data.ai.effort}` : ""}` : "AI planning")}
        <div className="ml-auto min-w-[220px]">
          <p className="text-xs text-itv-muted">
            AI spend this month: <span className="tabular-nums text-itv-text">{formatCents(spent)}</span> of{" "}
            <span className="tabular-nums text-itv-text">{budget > 0 ? formatCents(budget) : "no budget set"}</span>
          </p>
          {budget > 0 ? <ProgressBar value={pct} tone={pct >= 100 ? "live" : pct >= 80 ? "gold" : "accent"} className="mt-1" label="AI budget used" /> : null}
        </div>
      </div>
      {warnings.length ? (
        <ul className="mt-3 list-disc space-y-0.5 pl-5 text-xs text-itv-warn">
          {warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

// ─── asset picker ───
function AssetPicker({ selected, onSelect }: { selected: string | null; onSelect: (id: string) => void }) {
  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  const qs = new URLSearchParams({ page: "1", limit: "30", status: "acquired", rights: "approved" });
  if (q) qs.set("q", q);
  const { data, error, isLoading } = useSWR<{ items: AssetOption[]; total: number }>(`${FACTORY_API}/assets?${qs.toString()}`, swrFetcher, {
    keepPreviousData: true,
  });

  return (
    <Section title="Start from an asset">
      <p className="mb-3 text-xs text-itv-muted">Acquired assets with approved rights. Pick one to analyze it and plan episodes.</p>
      <form
        className="mb-3 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setQ(qInput.trim());
        }}
      >
        <input className={fieldCls} value={qInput} onChange={(e) => setQInput(e.target.value)} placeholder="Search title, series or identifier" />
        <Button type="submit" size="sm" variant="subtle">
          Search
        </Button>
      </form>
      {error ? <ErrorLine>{errMsg(error)}</ErrorLine> : null}
      {isLoading && !data ? (
        <div className="grid place-items-center py-6">
          <Spinner />
        </div>
      ) : (
        <ul className="max-h-72 divide-y divide-itv-border overflow-y-auto rounded-md border border-itv-border">
          {(data?.items ?? []).map((a) => (
            <li key={a.id}>
              <button
                type="button"
                onClick={() => onSelect(a.id)}
                aria-pressed={selected === a.id}
                className={`flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-itv-surface2 ${selected === a.id ? "bg-itv-surface2" : ""}`}
              >
                <Thumb src={a.thumbnail_url} alt="" className="h-[34px] w-[60px]" />
                <div className="min-w-0 flex-1">
                  <p className={`line-clamp-1 text-sm ${selected === a.id ? "text-itv-accent" : ""}`}>{a.title}</p>
                  <p className="text-[11px] text-itv-muted">{[a.release_year, formatDuration(a.runtime_seconds)].filter(Boolean).join(" · ")}</p>
                </div>
                <Badge tone={rightsTone(a.rights_status)}>{rightsLabel(a.rights_status)}</Badge>
              </button>
            </li>
          ))}
          {data && !data.items.length ? (
            <li className="px-3 py-6 text-center text-sm text-itv-muted">
              No acquired, rights-approved assets{q ? ` match “${q}”` : ""}.{" "}
              <Link href="/admin/factory/library" className="text-itv-accent hover:underline">
                Media Library
              </Link>
            </li>
          ) : null}
        </ul>
      )}
    </Section>
  );
}

// ─── analysis ───
function StageLine({ name, value }: { name: string; value: string | undefined }) {
  const v = value ?? "pending";
  const tone = v === "done" ? "text-itv-success" : v.startsWith("skipped") ? "text-itv-warn" : "text-itv-muted";
  return (
    <li className="flex justify-between gap-3 text-xs">
      <span className="text-itv-muted">{humanize(name)}</span>
      <span className={tone}>{v}</span>
    </li>
  );
}

function AnalysisPanel({ assetId }: { assetId: string }) {
  const perms = useFactoryMe();
  const canAnalyze = perms.canEdit || perms.has("acquisition_manager");
  const { data: rows, error, mutate } = useSWR<AnalysisRow[]>(`${FACTORY_API}/assets/${assetId}/analyses`, swrFetcher, {
    refreshInterval: (d) => (d?.some((r) => LIVE_ANALYSIS_STATUSES.includes(r.status)) ? 3000 : 0),
  });
  const [chosen, setChosen] = useState<string | null>(null);
  const [threshold, setThreshold] = useState("10");
  const [transcribe, setTranscribe] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [blockers, setBlockers] = useState<string[]>([]);

  const current = rows?.find((r) => r.id === chosen) ?? rows?.[0];

  const start = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    setBlockers([]);
    try {
      const t = Math.min(100, Math.max(1, Number(threshold) || 10));
      const res = await api.post(`${FACTORY_API}/assets/${assetId}/analyses`, { sceneThreshold: t, transcribe });
      setChosen(res.data?.data?.id ?? null);
      void mutate();
    } catch (e2) {
      setErr(errMsg(e2));
      setBlockers(errBlockers(e2));
    } finally {
      setBusy(false);
    }
  };

  const running = current && LIVE_ANALYSIS_STATUSES.includes(current.status);

  return (
    <Section
      title="Analysis"
      actions={
        <Link href={`/admin/factory/library/${assetId}`} className="text-xs text-itv-accent hover:underline">
          Asset page →
        </Link>
      }
    >
      {error ? <ErrorLine>{errMsg(error)}</ErrorLine> : null}
      {canAnalyze ? (
        <form onSubmit={start} className="mb-4 flex flex-wrap items-end gap-3">
          <label className="w-40">
            <span className={labelCls}>Scene threshold (1–100)</span>
            <input className={fieldCls} type="number" min={1} max={100} value={threshold} onChange={(e) => setThreshold(e.target.value)} />
          </label>
          <label className="flex items-center gap-2 pb-2 text-sm">
            <input type="checkbox" checked={transcribe} onChange={(e) => setTranscribe(e.target.checked)} />
            Transcribe speech
          </label>
          <Button type="submit" size="sm" isLoading={busy} disabled={!!running}>
            {rows?.length ? "Run new analysis" : "Run analysis"}
          </Button>
          <p className="w-full text-[11px] text-itv-faint">Lower thresholds find more scene cuts. Transcription is needed for AI planning.</p>
        </form>
      ) : (
        <p className="mb-3 text-xs text-itv-muted">You have read-only access to production.</p>
      )}
      {err ? (
        <div className="mb-3 space-y-1">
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

      {!rows ? (
        <div className="grid place-items-center py-6">
          <Spinner />
        </div>
      ) : !rows.length ? (
        <p className="text-sm text-itv-muted">This asset hasn’t been analyzed yet.</p>
      ) : (
        <>
          {rows.length > 1 ? (
            <label className="mb-3 block">
              <span className={labelCls}>Analysis run</span>
              <select className={fieldCls} value={current?.id ?? ""} onChange={(e) => setChosen(e.target.value)}>
                {rows.map((r) => (
                  <option key={r.id} value={r.id}>
                    {formatDate(r.created_at, true)} — {humanize(r.status)}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {current ? <AnalysisSummary row={current} /> : null}
          {current?.status === "completed" ? <PlanPanel analysisId={current.id} canEdit={perms.canEdit} /> : null}
        </>
      )}
    </Section>
  );
}

function AnalysisSummary({ row }: { row: AnalysisRow }) {
  const live = LIVE_ANALYSIS_STATUSES.includes(row.status);
  const stages = row.stages ?? {};
  return (
    <div className="rounded-md border border-itv-border bg-itv-bg p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <Badge tone={analysisStatusTone(row.status)} dot={row.status === "running"}>
          {humanize(row.status)}
        </Badge>
        <span className="text-xs text-itv-muted">Started {formatDate(row.created_at, true)}</span>
      </div>
      {live ? (
        <div className="mb-3">
          <ProgressBar value={Number(row.progress ?? 0)} label="Analysis progress" />
          <p className="mt-1 text-xs tabular-nums text-itv-muted">{Number(row.progress ?? 0)}% · refreshing every 3 seconds</p>
        </div>
      ) : null}
      {row.error ? <p className="mb-2 text-xs text-itv-live">{row.error}</p> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <ul className="space-y-1">
          <StageLine name="scenes" value={stages.scenes} />
          <StageLine name="silences" value={stages.silences} />
          <StageLine name="transcript" value={stages.transcript} />
        </ul>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
          <dt className="text-itv-muted">Duration</dt>
          <dd className="tabular-nums">{formatTimecode(row.duration_seconds)}</dd>
          <dt className="text-itv-muted">Scenes</dt>
          <dd className="tabular-nums">{row.scene_count ?? "—"}</dd>
          <dt className="text-itv-muted">Transcript</dt>
          <dd className="tabular-nums">{row.segment_count != null ? `${row.segment_count} segments` : "—"}</dd>
          <dt className="text-itv-muted">Language</dt>
          <dd>{row.language ?? "—"}</dd>
        </dl>
      </div>
    </div>
  );
}

// ─── plans ───
function PlanPanel({ analysisId, canEdit }: { analysisId: string; canEdit: boolean }) {
  const { data: detail, mutate } = useSWR<AnalysisDetail>(`${FACTORY_API}/analyses/${analysisId}`, swrFetcher);
  const [target, setTarget] = useState("300");
  const [provider, setProvider] = useState<"auto" | "anthropic" | "heuristic">("auto");
  const [plan, setPlan] = useState<PlanRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [loadingPlan, setLoadingPlan] = useState<string | null>(null);

  const noTranscript = detail && !detail.segments.length;

  const run = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      const t = Math.min(1800, Math.max(30, Math.round(Number(target) || 300)));
      // AI planning can take a while; allow longer than the default 10s.
      const res = await api.post(`${FACTORY_API}/analyses/${analysisId}/plan`, { targetEpisodeSeconds: t, provider }, { timeout: 180_000 });
      setPlan(res.data?.data ?? null);
      void mutate();
    } catch (e2) {
      setErr(errMsg(e2));
    } finally {
      setBusy(false);
    }
  };

  const open = async (id: string) => {
    setLoadingPlan(id);
    setErr("");
    try {
      const res = await api.get(`${FACTORY_API}/plans/${id}`);
      setPlan(res.data?.data ?? null);
    } catch (e2) {
      setErr(errMsg(e2));
    } finally {
      setLoadingPlan(null);
    }
  };

  return (
    <div className="mt-4 space-y-4">
      <div>
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-itv-muted">Plan episodes</h3>
        {canEdit ? (
          <form onSubmit={run} className="flex flex-wrap items-end gap-3">
            <label className="w-44">
              <span className={labelCls}>Target length (sec, 30–1800)</span>
              <input className={fieldCls} type="number" min={30} max={1800} value={target} onChange={(e) => setTarget(e.target.value)} />
            </label>
            <label className="w-48">
              <span className={labelCls}>Planner</span>
              <select className={fieldCls} value={provider} onChange={(e) => setProvider(e.target.value as typeof provider)}>
                <option value="auto">Auto (AI, else heuristic)</option>
                <option value="anthropic">AI only</option>
                <option value="heuristic">Heuristic only</option>
              </select>
            </label>
            <Button type="submit" size="sm" variant="gold" isLoading={busy}>
              Plan episodes
            </Button>
            {noTranscript ? (
              <p className="w-full text-[11px] text-itv-warn">
                No transcript on this analysis: “Auto” will use the heuristic, and “AI only” will be refused.
              </p>
            ) : null}
          </form>
        ) : null}
        {err ? (
          <div className="mt-2">
            <ErrorLine>{err}</ErrorLine>
          </div>
        ) : null}
      </div>

      {detail?.plans?.length ? (
        <div>
          <p className={labelCls}>Earlier plans</p>
          <ul className="divide-y divide-itv-border rounded-md border border-itv-border text-xs">
            {detail.plans.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-2 px-3 py-1.5">
                <Badge tone={p.provider === "anthropic" ? "accent" : "neutral"}>{p.provider === "anthropic" ? "AI" : "Heuristic"}</Badge>
                <span className="tabular-nums">{p.episode_count ?? "—"} episodes</span>
                <span className="text-itv-muted">target {formatDuration(p.target_episode_seconds)}</span>
                {p.fallback_reason ? <span className="text-itv-warn">fallback</span> : null}
                <span className="text-itv-muted">{formatDate(p.created_at, true)}</span>
                <Button size="sm" variant="ghost" className="ml-auto" isLoading={loadingPlan === p.id} onClick={() => void open(p.id)}>
                  {plan?.id === p.id ? "Showing" : "View"}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {plan ? <PlanView plan={plan} canEdit={canEdit} /> : null}
    </div>
  );
}

function PlanView({ plan, canEdit }: { plan: PlanRow; canEdit: boolean }) {
  const router = useRouter();
  const [title, setTitle] = useState(plan.result?.seriesTitle ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => setTitle(plan.result?.seriesTitle ?? ""), [plan.id, plan.result?.seriesTitle]);

  const episodes = plan.result?.episodes ?? [];
  const create = async () => {
    setBusy(true);
    setErr("");
    try {
      const body: Record<string, unknown> = { planId: plan.id };
      if (title.trim()) body.title = title.trim();
      const res = await api.post(`${FACTORY_API}/series`, body, { timeout: 60_000 });
      const id = res.data?.data?.id as string | undefined;
      if (id) router.push(`/admin/factory/production/${id}`);
    } catch (e2) {
      setErr(errMsg(e2));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-md border border-itv-border bg-itv-bg p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
        <Badge tone={plan.provider === "anthropic" ? "accent" : "neutral"}>{plan.provider === "anthropic" ? "AI plan" : "Heuristic plan"}</Badge>
        {plan.model ? <span className="font-mono text-itv-muted">{plan.model}</span> : null}
        <span className="text-itv-muted">cost {formatCents(Number(plan.cost_cents ?? 0))}</span>
        {plan.cached ? <Badge tone="neutral">Cached — no new charge</Badge> : null}
      </div>
      {plan.fallback_reason ? (
        <p className="mb-2 rounded border border-itv-warn bg-itv-warn-dim px-2 py-1.5 text-xs text-itv-warn">
          Heuristic fallback: {plan.fallback_reason}
        </p>
      ) : null}
      {plan.result?.seriesTitle ? <p className="font-display text-lg">{plan.result.seriesTitle}</p> : null}
      {plan.result?.logline ? <p className="mb-2 text-sm text-itv-muted">{plan.result.logline}</p> : null}
      {plan.result?.contentNotes?.length ? (
        <ul className="mb-3 list-disc pl-5 text-xs text-itv-muted">
          {plan.result.contentNotes.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      ) : null}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-xs">
          <thead className="text-left uppercase tracking-wide text-itv-muted">
            <tr>
              <th className="pb-2 pr-2 font-medium">#</th>
              <th className="pb-2 pr-2 font-medium">Title</th>
              <th className="pb-2 pr-2 font-medium">Start – end</th>
              <th className="pb-2 pr-2 font-medium">Length</th>
              <th className="pb-2 font-medium">Synopsis</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-itv-border align-top">
            {episodes.map((e, i) => (
              <tr key={i}>
                <td className="py-1.5 pr-2 tabular-nums text-itv-muted">{i + 1}</td>
                <td className="py-1.5 pr-2 font-medium">{e.title}</td>
                <td className="whitespace-nowrap py-1.5 pr-2 tabular-nums">
                  {formatTimecode(e.start)} – {formatTimecode(e.end)}
                </td>
                <td className="py-1.5 pr-2 tabular-nums">{formatTimecode(Number(e.end) - Number(e.start))}</td>
                <td className="py-1.5 text-itv-muted">
                  {e.synopsis}
                  {e.hook ? <span className="mt-0.5 block text-itv-faint">Hook: {e.hook}</span> : null}
                </td>
              </tr>
            ))}
            {!episodes.length ? (
              <tr>
                <td colSpan={5} className="py-3 text-itv-muted">
                  This plan has no episodes.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      {canEdit && episodes.length ? (
        <div className="mt-3 flex flex-wrap items-end gap-2 border-t border-itv-border pt-3">
          <label className="min-w-[220px] flex-1">
            <span className={labelCls}>Series title</span>
            <input className={fieldCls} value={title} maxLength={300} onChange={(e) => setTitle(e.target.value)} placeholder="Defaults to the plan’s title" />
          </label>
          <Button size="sm" isLoading={busy} onClick={() => void create()}>
            Create series from this plan
          </Button>
        </div>
      ) : null}
      {err ? (
        <div className="mt-2">
          <ErrorLine>{err}</ErrorLine>
        </div>
      ) : null}
    </div>
  );
}

// ─── series list ───
const SERIES_FILTERS = [{ value: "", label: "All" }, ...SERIES_STATUSES.map((s) => ({ value: s, label: humanize(s) }))];

function SeriesList() {
  const [status, setStatus] = useState("");
  const { data, error, isLoading } = useSWR<SeriesRow[]>(`${FACTORY_API}/series${status ? `?status=${status}` : ""}`, swrFetcher, {
    keepPreviousData: true,
  });
  return (
    <Section title={`Micro-series${data ? ` (${data.length})` : ""}`}>
      <Tabs items={SERIES_FILTERS} value={status} onChange={setStatus} className="-mt-2 mb-3" />
      {error ? <ErrorLine>{errMsg(error)}</ErrorLine> : null}
      {isLoading && !data ? (
        <div className="grid place-items-center py-10">
          <Spinner />
        </div>
      ) : (
        <ul className="divide-y divide-itv-border">
          {(data ?? []).map((s) => (
            <li key={s.id}>
              <Link href={`/admin/factory/production/${s.id}`} className="group flex items-center gap-3 py-2.5">
                <Thumb src={s.thumbnail_url} alt="" className="h-[45px] w-20" />
                <div className="min-w-0 flex-1">
                  <p className="line-clamp-1 text-sm font-medium group-hover:text-itv-accent">{s.title}</p>
                  <p className="line-clamp-1 text-xs text-itv-muted">From {s.asset_title}</p>
                  <p className="text-[11px] tabular-nums text-itv-faint">
                    {s.episode_count} episodes · {s.rendered_count} rendered · {s.approved_count} approved · target{" "}
                    {formatDuration(s.target_episode_seconds)} · updated {formatDate(s.updated_at)}
                  </p>
                </div>
                <Badge tone={seriesStatusTone(s.status)}>{humanize(s.status)}</Badge>
              </Link>
            </li>
          ))}
          {data && !data.length ? (
            <li className="py-8 text-center text-sm text-itv-muted">
              No series{status ? ` with status “${humanize(status)}”` : ""} yet. Analyze an asset and create one from a plan.
            </li>
          ) : null}
        </ul>
      )}
    </Section>
  );
}
