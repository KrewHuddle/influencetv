"use client";
import { useState } from "react";
import Link from "next/link";
import useSWR from "swr";
import { api, swrFetcher } from "@/lib/api";
import { Badge, Button, ProgressBar, Spinner, Tabs } from "@/components/ui";
import { ErrorLine, PageHeader } from "@/components/factory/FactoryUI";
import {
  FACTORY_API,
  LIVE_JOB_STATUSES,
  errMsg,
  formatBytes,
  formatDate,
  humanize,
  jobStatusTone,
  useFactoryMe,
} from "@/lib/factory";

interface Job {
  id: string;
  asset_id: string;
  title: string;
  source_name: string;
  source_filename: string;
  status: string;
  progress_pct: number | string | null;
  bytes_downloaded: number | string | null;
  expected_size_bytes: number | string | null;
  attempts: number;
  error: string | null;
  scheduled_for: string | null;
  created_at: string;
  finished_at: string | null;
}

type Action = "pause" | "resume" | "cancel" | "retry";

const FILTERS = [
  { value: "", label: "All" },
  { value: "downloading", label: "Downloading" },
  { value: "queued", label: "Queued" },
  { value: "scheduled", label: "Scheduled" },
  { value: "paused", label: "Paused" },
  { value: "failed", label: "Failed" },
  { value: "completed", label: "Completed" },
  { value: "cancelled", label: "Cancelled" },
];

function actionsFor(status: string): Action[] {
  const a: Action[] = [];
  if (LIVE_JOB_STATUSES.includes(status)) a.push("pause");
  if (status === "paused") a.push("resume");
  if (LIVE_JOB_STATUSES.includes(status) || status === "paused") a.push("cancel");
  if (status === "failed" || status === "cancelled") a.push("retry");
  return a;
}

export default function AcquisitionQueuePage() {
  const perms = useFactoryMe();
  const [status, setStatus] = useState("");
  const { data, error, isLoading, mutate } = useSWR<Job[]>(
    `${FACTORY_API}/acquisitions${status ? `?status=${status}` : ""}`,
    swrFetcher,
    { refreshInterval: 2000, shouldRetryOnError: false }
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState("");

  const act = async (job: Job, action: Action) => {
    if (action === "cancel" && !confirm(`Cancel the download of “${job.source_filename}”?`)) return;
    setBusy(`${job.id}:${action}`);
    setActionErr("");
    try {
      await api.post(`${FACTORY_API}/acquisitions/${job.id}/${action}`);
      void mutate();
    } catch (e) {
      setActionErr(errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="px-6 py-6">
      <PageHeader title="Acquisition Queue" subtitle="Downloads from approved sources. Every file is checksummed on arrival. Refreshes every 2 seconds." />
      <Tabs items={FILTERS} value={status} onChange={setStatus} className="mb-4" />
      {error ? <ErrorLine>{errMsg(error)}</ErrorLine> : null}
      {actionErr ? <div className="mb-3"><ErrorLine>{actionErr}</ErrorLine></div> : null}
      {isLoading && !data ? (
        <div className="grid place-items-center py-16">
          <Spinner />
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-itv-border">
          <table className="w-full min-w-[900px] text-sm">
            <thead className="bg-itv-surface text-left text-[11px] uppercase tracking-wide text-itv-muted">
              <tr>
                <th className="px-3 py-2 font-medium">Asset / file</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="w-64 px-3 py-2 font-medium">Progress</th>
                <th className="px-3 py-2 font-medium">Attempts</th>
                <th className="px-3 py-2 font-medium">Timing</th>
                <th className="px-3 py-2 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-itv-border">
              {(data ?? []).map((j) => {
                const pct = Number(j.progress_pct ?? 0);
                const tone = j.status === "failed" ? "live" : j.status === "completed" ? "success" : "accent";
                return (
                  <tr key={j.id} className="align-top">
                    <td className="px-3 py-2.5">
                      <Link href={`/admin/factory/library/${j.asset_id}`} className="font-medium hover:text-itv-accent">
                        {j.title}
                      </Link>
                      <p className="break-all text-xs text-itv-muted">
                        {j.source_name} · {j.source_filename}
                      </p>
                      {j.error ? <p className="mt-1 text-xs text-itv-live">{j.error}</p> : null}
                    </td>
                    <td className="px-3 py-2.5">
                      <Badge tone={jobStatusTone(j.status)} dot={j.status === "downloading"}>
                        {humanize(j.status)}
                      </Badge>
                    </td>
                    <td className="px-3 py-2.5">
                      <ProgressBar value={pct} tone={tone} label={`${j.title} progress`} />
                      <p className="mt-1 text-xs tabular-nums text-itv-muted">
                        {pct.toFixed(0)}% · {formatBytes(j.bytes_downloaded ?? 0)} / {formatBytes(j.expected_size_bytes)}
                      </p>
                    </td>
                    <td className="px-3 py-2.5 tabular-nums">{j.attempts}</td>
                    <td className="px-3 py-2.5 text-xs text-itv-muted">
                      <p>Created {formatDate(j.created_at, true)}</p>
                      {j.scheduled_for ? <p>Scheduled {formatDate(j.scheduled_for, true)}</p> : null}
                      {j.finished_at ? <p>Finished {formatDate(j.finished_at, true)}</p> : null}
                    </td>
                    <td className="px-3 py-2.5">
                      {perms.canAcquire ? (
                        <div className="flex justify-end gap-1.5">
                          {actionsFor(j.status).map((a) => (
                            <Button
                              key={a}
                              size="sm"
                              variant={a === "cancel" ? "ghost" : "subtle"}
                              isLoading={busy === `${j.id}:${a}`}
                              disabled={!!busy && busy !== `${j.id}:${a}`}
                              onClick={() => void act(j, a)}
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
                  <td colSpan={6} className="px-3 py-10 text-center text-itv-muted">
                    No jobs{status ? ` with status “${humanize(status)}”` : ""}. Queue downloads from an asset page.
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
