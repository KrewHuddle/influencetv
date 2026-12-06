"use client";
import Link from "next/link";
import useSWR from "swr";
import { swrFetcher } from "@/lib/api";
import { Badge } from "@/components/ui/Badge";
import { buttonClasses } from "@/components/ui/Button";
import { formatLength, type LibraryVideo } from "./shared";

const STATUS: Record<
  LibraryVideo["status"],
  { label: string; tone: "success" | "warn" | "live" | "neutral" }
> = {
  ready: { label: "Ready to air", tone: "success" },
  processing: { label: "Processing", tone: "warn" },
  uploading: { label: "Uploading", tone: "neutral" },
  failed: { label: "Failed", tone: "live" },
  rejected: { label: "Rejected", tone: "live" },
};

export function LibraryTab({ channelId }: { channelId: string }) {
  const { data, isLoading } = useSWR<{ items: LibraryVideo[]; total: number }>(
    `/api/portal/channels/${channelId}/library?limit=100`,
    swrFetcher,
    // Processing finishes on its own; keep the list current without a reload.
    { shouldRetryOnError: false, refreshInterval: 20_000 }
  );
  const videos = data?.items ?? [];

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-[12px] text-itv-muted">
          Everything your team has uploaded. Only videos marked ready can be scheduled.
        </p>
        <Link href="/studio/upload" className={buttonClasses("primary", "sm")}>
          Upload video
        </Link>
      </div>

      <div className="border border-itv-border">
        {videos.map((v) => {
          const s = STATUS[v.status];
          return (
            <div
              key={v.id}
              className="flex items-center gap-3 border-b border-itv-border px-4 py-3 last:border-b-0"
            >
              <div className="h-12 w-20 shrink-0 overflow-hidden bg-itv-surface2">
                {v.thumbnail_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={v.thumbnail_url} alt="" className="h-full w-full object-cover" />
                ) : null}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{v.title ?? "Untitled"}</p>
                <p className="text-[12px] text-itv-muted">
                  {[formatLength(v.duration_seconds), v.uploaded_by && `by ${v.uploaded_by}`]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                {v.status === "rejected" && v.rejection_reason ? (
                  <p className="mt-1 text-[12px] text-itv-live">Reason: {v.rejection_reason}</p>
                ) : null}
              </div>
              <Badge tone={s.tone}>{s.label}</Badge>
            </div>
          );
        })}
        {!videos.length && (
          <p className="p-4 text-sm text-itv-muted">
            {isLoading ? "Loading…" : "No uploads yet. Upload your first video to start programming."}
          </p>
        )}
      </div>
      {data && data.total > videos.length ? (
        <p className="mt-3 text-[12px] text-itv-muted">
          Showing the newest {videos.length} of {data.total}.
        </p>
      ) : null}
    </div>
  );
}
