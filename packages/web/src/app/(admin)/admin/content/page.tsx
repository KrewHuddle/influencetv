"use client";
import { useState } from "react";
import useSWR from "swr";
import { api, swrFetcher } from "@/lib/api";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";

interface AdminVideo {
  id: string;
  title: string;
  status: string;
  creator_name: string | null;
  view_count: number;
  duration_seconds?: number | null;
  is_vertical?: boolean | null;
  /** Processing has produced something to play (or it is a YouTube title). */
  playable?: boolean;
  rejection_reason?: string | null;
  /** Set while it waits to be released. */
  release_at?: string | null;
  import_error?: string | null;
}

const TABS = ["all", "scheduled", "review", "processing", "ready", "rejected"];
const TAB_NAMES: Record<string, string> = { scheduled: "waiting to release" };

export default function AdminContentPage() {
  const [tab, setTab] = useState("all");
  const { data, mutate } = useSWR<{ items: AdminVideo[] }>(
    `/api/admin/videos?limit=25${tab !== "all" ? `&status=${tab}` : ""}`,
    swrFetcher,
    { shouldRetryOnError: false }
  );

  const act = async (id: string, action: "approve" | "reject") => {
    await api.patch(`/api/admin/videos/${id}/${action}`, action === "reject" ? { reason: "policy" } : {}).catch(() => undefined);
    void mutate();
  };
  // What the status means in plain words. A video is only really ready once
  // processing has produced something to play.
  const label = (v: AdminVideo): string =>
    v.status === "uploading" ? "Waiting to process"
    : v.status === "processing" ? "Processing"
    : v.status === "failed" ? (v.import_error ? "Import failed" : "Processing failed")
    : v.status === "scheduled" ? (v.release_at ? `Goes out ${new Date(v.release_at).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}` : "Waiting to release")
    : v.status === "rejected" && v.rejection_reason?.startsWith("needs review") ? "Needs review"
    : v.status === "rejected" ? (v.playable ? "Hidden" : "Hidden until processed")
    : v.playable ? "Ready" : "Not processed yet";

  return (
    <div className="px-6 py-6">
      <h1 className="mb-4 font-display text-2xl">Content Library</h1>
      <div className="mb-4 flex gap-2">
        {TABS.map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`rounded-full px-3 py-1 text-xs capitalize ${
              tab === t ? "bg-itv-accent text-itv-on-accent" : "border border-itv-border text-itv-muted"
            }`}
          >
            {TAB_NAMES[t] ?? t}
          </button>
        ))}
      </div>
      <div className="space-y-2">
        {(data?.items ?? []).map((v) => (
          <div key={v.id} className="flex items-center justify-between rounded-lg border border-itv-border bg-itv-surface p-3">
            <div>
              <p className="text-sm">{v.title}</p>
              <p className="text-xs text-itv-muted">
                {v.creator_name} · {v.view_count} views
                {v.duration_seconds ? ` · ${Math.round(v.duration_seconds / 60)} min` : ""}
                {v.is_vertical ? " · phone-sized" : ""}
              </p>
              {v.status === "rejected" && v.rejection_reason ? (
                <p className="text-xs text-itv-faint">{v.rejection_reason}</p>
              ) : null}
              {v.status === "failed" && v.import_error ? <p className="text-xs text-itv-faint">{v.import_error}</p> : null}
            </div>
            <div className="flex items-center gap-2">
              <Badge>{label(v)}</Badge>
              {/* Showing a video needs something to play; hiding one is always possible. */}
              {v.playable && v.status !== "ready" ? (
                <Button variant="ghost" className="text-xs" onClick={() => act(v.id, "approve")}>{v.status === "scheduled" ? "Release now" : "Show"}</Button>
              ) : null}
              {v.status !== "rejected" ? (
                <Button variant="ghost" className="text-xs text-itv-accent" onClick={() => act(v.id, "reject")}>Hide</Button>
              ) : null}
            </div>
          </div>
        ))}
        {!data?.items?.length && <p className="text-sm text-itv-muted">Nothing here.</p>}
      </div>
    </div>
  );
}
