"use client";
import { useState } from "react";
import Link from "next/link";
import useSWR from "swr";
import { api, swrFetcher } from "@/lib/api";
import { Badge, Button, ProgressBar, Spinner, Tabs } from "@/components/ui";
import { ErrorLine, PageHeader } from "@/components/factory/FactoryUI";
import {
  FACTORY_API,
  LIVE_RENDER_STATUSES,
  errBlockers,
  errMsg,
  formatDate,
  formatTimecode,
  humanize,
  renderStatusTone,
  useFactoryMe,
  type RenderRow,
} from "@/lib/factory";

type Action = "cancel" | "retry";

const FILTERS = [
  { value: "", label: "All" },
  { value: "running", label: "Running" },
  { value: "queued", label: "Queued" },
  { value: "failed", label: "Failed" },
  { value: "completed", label: "Completed" },
  { value: "cancelled", label: "Cancelled" },
];

function actionsFor(status: string): Action[] {
  if (LIVE_RENDER_STATUSES.includes(status)) return ["cancel"];
  if (status === "failed" || status === "cancelled") return ["retry"];
  return [];
}

export default function RenderQueuePage() {
  const perms = useFactoryMe();
  const [status, setStatus] = useState("");
  const { data, error, isLoading, mutate } = useSWR<RenderRow[]>(`${FACTORY_API}/renders${status ? `?status=${status}` : ""}`, swrFetcher, {
    refreshInterval: (d) => (d?.some((r) => LIVE_RENDER_STATUSES.includes(r.status)) ? 3000 : 15_000),
    shouldRetryOnError: false,
  });
  const [busy, setBusy] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState("");
  const [blockers, setBlockers] = useState<string[]>([]);
  const live = data?.some((r) => LIVE_RENDER_STATUSES.includes(r.status));

  const act = async (r: RenderRow, action: Action) => {
    if (action === "cancel" && !confirm(`Cancel the render of “${r.episode_title}”?`)) return;
    setBusy(`${r.id}:${action}`);
    setActionErr("");
    setBlockers([]);
    try {
      await api.post(`${FACTORY_API}/renders/${r.id}/${action}`);
      void mutate();
    } catch (e) {
      setActionErr(errMsg(e));
      setBlockers(errBlockers(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="px-6 py-6">
      <PageHeader
        title="Render Queue"
        subtitle={`Episode renders: EDL cut, branding, captions and loudness. ${live ? "Refreshing every 3 seconds." : "Checks for new renders every 15 seconds."}`}
      />
      <Tabs items={FILTERS} value={status} onChange={setStatus} className="mb-4" />
      {error ? <ErrorLine>{errMsg(error)}</ErrorLine> : null}
      {actionErr ? (
        <div className="mb-3 space-y-1">
          <ErrorLine>{actionErr}</ErrorLine>
          {blockers.length ? (
            <ul className="list-disc pl-5 text-xs text-itv-live">
              {blockers.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      {isLoading && !data ? (
        <div className="grid place-items-center py-16">
          <Spinner />
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-itv-border">
          <table className="w-full min-w-[900px] text-sm">
            <thead className="bg-itv-surface text-left text-[11px] uppercase tracking-wide text-itv-muted">
              <tr>
                <th className="px-3 py-2 font-medium">Episode / series</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="w-56 px-3 py-2 font-medium">Progress</th>
                <th className="px-3 py-2 font-medium">Edit</th>
                <th className="px-3 py-2 font-medium">Attempts</th>
                <th className="px-3 py-2 font-medium">Timing</th>
                <th className="px-3 py-2 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-itv-border">
              {(data ?? []).map((r) => {
                const pct = Number(r.progress ?? 0);
                const tone = r.status === "failed" ? "live" : r.status === "completed" ? "success" : "accent";
                return (
                  <tr key={r.id} className="align-top">
                    <td className="px-3 py-2.5">
                      <Link href={`/admin/factory/production/${r.series_id}`} className="font-medium hover:text-itv-accent">
                        {r.episode_number}. {r.episode_title}
                      </Link>
                      <p className="text-xs text-itv-muted">{r.series_title}</p>
                      {r.error ? <p className="mt-1 text-xs text-itv-live">{r.error}</p> : null}
                      {r.warnings?.length ? (
                        <ul className="mt-1 list-disc pl-4 text-[11px] text-itv-warn">
                          {r.warnings.map((w, i) => (
                            <li key={i}>{w}</li>
                          ))}
                        </ul>
                      ) : null}
                    </td>
                    <td className="px-3 py-2.5">
                      <Badge tone={renderStatusTone(r.status)} dot={r.status === "running"}>
                        {humanize(r.status)}
                      </Badge>
                    </td>
                    <td className="px-3 py-2.5">
                      <ProgressBar value={pct} tone={tone} label={`${r.episode_title} render progress`} />
                      <p className="mt-1 text-xs tabular-nums text-itv-muted">{pct.toFixed(0)}%</p>
                    </td>
                    <td className="px-3 py-2.5 text-xs tabular-nums">
                      <p>v{r.edl_version}</p>
                      <p className="text-itv-muted">{formatTimecode(r.total_seconds)}</p>
                    </td>
                    <td className="px-3 py-2.5 tabular-nums">{r.attempts}</td>
                    <td className="px-3 py-2.5 text-xs text-itv-muted">
                      <p>Queued {formatDate(r.created_at, true)}</p>
                      {r.started_at ? <p>Started {formatDate(r.started_at, true)}</p> : null}
                      {r.finished_at ? <p>Finished {formatDate(r.finished_at, true)}</p> : null}
                    </td>
                    <td className="px-3 py-2.5">
                      {perms.canEdit ? (
                        <div className="flex justify-end gap-1.5">
                          {actionsFor(r.status).map((a) => (
                            <Button
                              key={a}
                              size="sm"
                              variant={a === "cancel" ? "ghost" : "subtle"}
                              isLoading={busy === `${r.id}:${a}`}
                              disabled={!!busy && busy !== `${r.id}:${a}`}
                              onClick={() => void act(r, a)}
                            >
                              {humanize(a)}
                            </Button>
                          ))}
                        </div>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
              {data && !data.length && (
                <tr>
                  <td colSpan={7} className="px-3 py-10 text-center text-itv-muted">
                    No renders{status ? ` with status “${humanize(status)}”` : ""}. Start one from a series in{" "}
                    <Link href="/admin/factory/production" className="text-itv-accent hover:underline">
                      Production
                    </Link>
                    .
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
