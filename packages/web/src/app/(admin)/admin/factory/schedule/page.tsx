"use client";
import { useMemo, useState } from "react";
import useSWR from "swr";
import { api, swrFetcher } from "@/lib/api";
import { Badge, Button, Spinner } from "@/components/ui";
import { ErrorLine, Kpi, PageHeader, Section } from "@/components/factory/FactoryUI";
import {
  FACTORY_API,
  SEGMENT_LABELS,
  errMsg,
  fieldCls,
  formatDate,
  formatDuration,
  labelCls,
  useFactoryMe,
  type GenerateResult,
  type LinearChannel,
  type ScheduleRun,
} from "@/lib/factory";

const WINDOWS = [
  { hours: 6, label: "Next 6 hours" },
  { hours: 24, label: "Next 24 hours" },
  { hours: 72, label: "Next 3 days" },
  { hours: 168, label: "Next 7 days" },
  { hours: 336, label: "Next 14 days" },
];

function inZone(iso: string, tz: string): string {
  return new Intl.DateTimeFormat(undefined, { timeZone: tz, weekday: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(new Date(iso));
}

/**
 * Transit TV schedule generator: builds a linear channel's schedule from its
 * dayparts, clocks and published episodes, previews it, and writes it into the
 * channel's schedule, which the playout engine airs (ad breaks go to the ad
 * decision engine; gaps get filler).
 */
export default function TransitSchedulePage() {
  const perms = useFactoryMe();
  const { data: channels, error: chErr, mutate: refreshChannels } = useSWR<LinearChannel[]>(`${FACTORY_API}/programming/channels`, swrFetcher);
  const [channelId, setChannelId] = useState("");
  const cid = channelId || channels?.[0]?.id || "";
  const channel = channels?.find((c) => c.id === cid);
  const [hours, setHours] = useState(24);
  const [preview, setPreview] = useState<GenerateResult | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const [done, setDone] = useState("");
  const { data: runs, mutate: refreshRuns } = useSWR<ScheduleRun[]>(cid ? `${FACTORY_API}/schedule/runs?channelId=${cid}` : null, swrFetcher);

  const generate = async (dryRun: boolean) => {
    if (!cid) return;
    if (!dryRun && !confirm(`Write this schedule to ${channel?.name}? Earlier generated programming in the window is replaced; manually scheduled shows stay.`)) return;
    setBusy(dryRun ? "preview" : "commit");
    setErr("");
    setDone("");
    const from = new Date();
    const to = new Date(+from + hours * 3_600_000);
    try {
      const r = await api.post(`${FACTORY_API}/schedule/generate`, { channelId: cid, from: from.toISOString(), to: to.toISOString(), dryRun });
      const out = r.data?.data as GenerateResult;
      setPreview(out);
      if (!dryRun) {
        setDone(`Scheduled ${out.totalItems} items${out.replaced ? `, replacing ${out.replaced} from earlier runs` : ""}. The channel picks up the change at its next item.`);
        void refreshRuns();
        void refreshChannels();
      }
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  const undo = async (run: ScheduleRun) => {
    if (!confirm("Take this run’s programming off the air from now on?")) return;
    setBusy(run.id);
    setErr("");
    try {
      await api.post(`${FACTORY_API}/schedule/runs/${run.id}/undo`);
      void refreshRuns();
      void refreshChannels();
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  const s = preview?.stats;
  const fill = s ? Math.round(((s.programSeconds + s.adSeconds + s.identSeconds) / Math.max(1, s.programSeconds + s.adSeconds + s.identSeconds + s.gapSeconds)) * 100) : 0;
  const tz = channel?.timezone ?? "UTC";
  const items = useMemo(() => preview?.items ?? [], [preview]);

  if (chErr) return <div className="px-6 py-6"><ErrorLine>{errMsg(chErr)}</ErrorLine></div>;
  return (
    <div className="px-6 py-6">
      <PageHeader title="Transit Schedule" subtitle="Generate a linear Transit TV schedule from published micro-episodes, check it, then send it to playout." />
      {!channels ? <div className="grid place-items-center py-16"><Spinner /></div> : !channels.length ? (
        <p className="text-sm text-itv-muted">There are no linear (live) channels yet. Create one under Broadcast → Channels.</p>
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-end gap-3">
            <div>
              <label className={labelCls} htmlFor="s-channel">Linear channel</label>
              <select id="s-channel" className={fieldCls} value={cid} onChange={(e) => { setChannelId(e.target.value); setPreview(null); }}>
                {channels.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <div>
              <label className={labelCls} htmlFor="s-window">Window</label>
              <select id="s-window" className={fieldCls} value={hours} onChange={(e) => setHours(Number(e.target.value))}>
                {WINDOWS.map((w) => <option key={w.hours} value={w.hours}>{w.label}</option>)}
              </select>
            </div>
            <p className="pb-2 text-xs text-itv-muted">
              {channel?.blocks ?? 0} active daypart{channel?.blocks === 1 ? "" : "s"} · times in {tz}
              {channel?.scheduled_until ? ` · generated through ${formatDate(channel.scheduled_until, true)}` : ""}
            </p>
            {perms.canProgram ? (
              <div className="ml-auto flex gap-2">
                <Button size="sm" variant="subtle" isLoading={busy === "preview"} disabled={!!busy} onClick={() => void generate(true)}>Preview</Button>
                <Button size="sm" variant="primary" isLoading={busy === "commit"} disabled={!!busy || !preview?.dryRun || !preview.totalItems} onClick={() => void generate(false)}>Send to playout</Button>
              </div>
            ) : <p className="ml-auto pb-2 text-xs text-itv-muted">Generating needs the programming director role.</p>}
          </div>
          {err ? <div className="mb-3"><ErrorLine>{err}</ErrorLine></div> : null}
          {done ? <p className="mb-3 text-sm text-itv-success" role="status">{done}</p> : null}

          {preview && s ? (
            <>
              <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                <Kpi label="Episodes" value={s.episodes} />
                <Kpi label="Ad breaks" value={s.adBreaks} sub={`${formatDuration(s.adSeconds)} of ads`} tone="gold" />
                <Kpi label="Program time" value={formatDuration(s.programSeconds)} />
                <Kpi label="Network IDs" value={formatDuration(s.identSeconds)} />
                <Kpi label="Filled" value={`${fill}%`} sub={`${formatDuration(s.gapSeconds)} goes to filler`} tone={fill < 80 ? "warn" : "success"} />
              </div>
              {preview.warnings.length ? (
                <div role="alert" className="mb-4 rounded-lg border border-itv-gold-border bg-itv-gold-dim px-4 py-3 text-xs">
                  <p className="mb-1 font-medium">Check before sending</p>
                  <ul className="list-disc space-y-0.5 pl-5">{preview.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
                </div>
              ) : null}
              <Section title={`${preview.dryRun ? "Preview" : "Scheduled"} · ${preview.totalItems} items${preview.truncated ? ` (first ${items.length} shown)` : ""}`} className="mb-5">
                <div className="max-h-[480px] overflow-y-auto">
                  <table className="w-full text-sm">
                    <thead className="sticky top-0 bg-itv-surface text-left text-[11px] uppercase tracking-wide text-itv-muted">
                      <tr>
                        <th className="py-1.5 pr-3 font-medium">Start ({tz})</th>
                        <th className="py-1.5 pr-3 font-medium">Length</th>
                        <th className="py-1.5 pr-3 font-medium">Segment</th>
                        <th className="py-1.5 font-medium">Title</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-itv-border">
                      {items.map((it, i) => (
                        <tr key={`${it.start}-${i}`}>
                          <td className="py-1.5 pr-3 tabular-nums">{inZone(it.start, tz)}</td>
                          <td className="py-1.5 pr-3 tabular-nums">{formatDuration((+new Date(it.end) - +new Date(it.start)) / 1000)}</td>
                          <td className="py-1.5 pr-3">
                            <Badge tone={it.segment === "program" ? "accent" : it.segment === "ad_break" ? "gold" : "neutral"}>{SEGMENT_LABELS[it.segment]}</Badge>
                          </td>
                          <td className="py-1.5">{it.title}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Section>
            </>
          ) : null}

          <Section title="Generated runs">
            {!runs ? <Spinner /> : !runs.length ? <p className="text-sm text-itv-muted">Nothing generated for this channel yet.</p> : (
              <table className="w-full text-sm">
                <thead className="text-left text-[11px] uppercase tracking-wide text-itv-muted">
                  <tr>
                    <th className="py-1.5 pr-3 font-medium">Created</th>
                    <th className="py-1.5 pr-3 font-medium">Window</th>
                    <th className="py-1.5 pr-3 font-medium">Items</th>
                    <th className="py-1.5 pr-3 font-medium">Still scheduled</th>
                    <th className="py-1.5 pr-3 font-medium">Status</th>
                    <th className="py-1.5" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-itv-border">
                  {runs.map((r) => (
                    <tr key={r.id}>
                      <td className="py-2 pr-3">{formatDate(r.created_at, true)}{r.created_by_name ? <span className="text-xs text-itv-muted"> · {r.created_by_name}</span> : null}</td>
                      <td className="py-2 pr-3 text-xs">{formatDate(r.window_start, true)} → {formatDate(r.window_end, true)}</td>
                      <td className="py-2 pr-3 tabular-nums">{r.items} ({r.episodes} episodes, {r.ad_breaks} ad breaks)</td>
                      <td className="py-2 pr-3 tabular-nums">{r.rows_remaining}</td>
                      <td className="py-2 pr-3"><Badge tone={r.status === "committed" ? (r.rows_remaining ? "success" : "neutral") : "neutral"}>{r.status === "undone" ? "Undone" : r.rows_remaining ? "On air" : "Replaced"}</Badge></td>
                      <td className="py-2 text-right">
                        {perms.canProgram && r.status === "committed" && r.rows_remaining ? (
                          <Button size="sm" variant="ghost" isLoading={busy === r.id} disabled={!!busy} onClick={() => void undo(r)}>Undo</Button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Section>
        </>
      )}
    </div>
  );
}
