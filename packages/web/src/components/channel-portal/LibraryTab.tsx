"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import useSWR from "swr";
import { api, swrFetcher } from "@/lib/api";
import { Badge } from "@/components/ui/Badge";
import { Button, buttonClasses } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { apiError, formatDateTime, formatLength, type LibraryVideo } from "./shared";
import { YouTubeImport } from "./YouTubeImport";
import { SwapYouTubeFiles } from "./SwapYouTubeFiles";

const STATUS: Record<
  LibraryVideo["status"],
  { label: string; tone: "success" | "warn" | "live" | "neutral" }
> = {
  ready: { label: "Ready to air", tone: "success" },
  scheduled: { label: "Waiting to release", tone: "warn" },
  processing: { label: "Processing", tone: "warn" },
  uploading: { label: "Uploading", tone: "neutral" },
  failed: { label: "Failed", tone: "live" },
  rejected: { label: "Rejected", tone: "live" },
};

export function LibraryTab({ channelId }: { channelId: string }) {
  const { toast } = useToast();
  const [importOpen, setImportOpen] = useState(false);
  const [swapOpen, setSwapOpen] = useState(false);
  const [thumbBusy, setThumbBusy] = useState<string | null>(null);
  const changeThumbnail = async (v: LibraryVideo, file: File) => {
    if (file.size > 10 * 1024 * 1024) {
      toast({ title: "That image is too big", description: "Thumbnails can be up to 10 MB.", variant: "error" });
      return;
    }
    setThumbBusy(v.id);
    try {
      const form = new FormData();
      form.append("image", file);
      await api.post(`/api/videos/${v.id}/thumbnail`, form, { headers: { "Content-Type": "multipart/form-data" } });
      toast({ title: "Thumbnail updated" });
      void mutate();
    } catch (err) {
      toast({ title: "Couldn\u2019t change the thumbnail", description: apiError(err, "Use a JPG, PNG or WebP up to 10 MB."), variant: "error" });
    } finally {
      setThumbBusy(null);
    }
  };
  const [youtubeAll, setYoutubeAll] = useState<LibraryVideo[]>([]);
  const { data, isLoading, mutate } = useSWR<{ items: LibraryVideo[]; total: number }>(
    `/api/portal/channels/${channelId}/library?limit=100`,
    swrFetcher,
    // Processing finishes on its own; keep the list current without a reload.
    { shouldRetryOnError: false, refreshInterval: 20_000 }
  );
  // A removed YouTube title stays in the table as "rejected"; hide those.
  const videos = (data?.items ?? []).filter(
    (v) => !(v.youtube_video_id && v.status === "rejected")
  );

  // Every YouTube title on the channel (the list above shows only the newest 100).
  useEffect(() => {
    if (!swapOpen) return;
    let cancelled = false;
    (async () => {
      const all: LibraryVideo[] = [];
      for (let page = 1; page <= 20; page++) {
        const d = await api
          .get<{ data: { items: LibraryVideo[]; total: number } }>(
            `/api/portal/channels/${channelId}/library?status=ready&limit=100&page=${page}`
          )
          .then((r) => r.data.data)
          .catch(() => null);
        if (!d) break;
        all.push(...d.items);
        if (all.length >= d.total || !d.items.length) break;
      }
      if (!cancelled) setYoutubeAll(all.filter((v) => v.youtube_video_id && !v.has_file && !v.replacing_since));
    })();
    return () => {
      cancelled = true;
    };
  }, [swapOpen, channelId]);

  const removeYouTube = async (v: LibraryVideo) => {
    try {
      await api.delete(`/api/portal/channels/${channelId}/youtube/${v.id}`);
      toast({ title: "Removed from library" });
      void mutate();
    } catch (err) {
      toast({ title: "Couldn\u2019t remove it", description: apiError(err, "Try again."), variant: "error" });
    }
  };

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-[12px] text-itv-muted">
          Everything your team has uploaded or added from YouTube. Only videos marked ready can be
          scheduled.
        </p>
        <div className="flex items-center gap-2">
          <Button variant="subtle" size="sm" onClick={() => setImportOpen(true)}>
            Add from YouTube
          </Button>
          <Button variant="subtle" size="sm" onClick={() => setSwapOpen(true)}>
            Add original files
          </Button>
          <Link href="/studio/upload" className={buttonClasses("primary", "sm")}>
            Upload video
          </Link>
        </div>
      </div>

      <YouTubeImport
        channelId={channelId}
        open={importOpen}
        onOpenChange={setImportOpen}
        onImported={() => void mutate()}
      />

      <SwapYouTubeFiles
        open={swapOpen}
        onOpenChange={setSwapOpen}
        videos={youtubeAll}
        onDone={() => void mutate()}
      />

      <div className="border border-itv-border">
        {videos.map((v) => {
          const s = STATUS[v.status];
          return (
            <div
              key={v.id}
              className="flex items-center gap-3 border-b border-itv-border px-4 py-3 last:border-b-0"
            >
              <label
                className="group relative h-12 w-20 shrink-0 cursor-pointer overflow-hidden bg-itv-surface2"
                title="Change thumbnail"
              >
                {v.thumbnail_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={v.thumbnail_url} alt="" className="h-full w-full object-cover" />
                ) : null}
                <span className="absolute inset-0 flex items-center justify-center bg-black/60 text-[10px] font-bold opacity-0 transition-opacity group-hover:opacity-100">
                  {thumbBusy === v.id ? "Uploading…" : "Change"}
                </span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="sr-only"
                  aria-label={`Change thumbnail for ${v.title ?? "this video"}`}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file) void changeThumbnail(v, file);
                  }}
                />
              </label>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{v.title ?? "Untitled"}</p>
                <p className="text-[12px] text-itv-muted">
                  {[
                    v.show_title
                      ? `${v.show_title}${v.season_number ? ` S${v.season_number}` : ""}${v.episode_number ? ` E${v.episode_number}` : ""}`
                      : null,
                    formatLength(v.duration_seconds),
                    v.youtube_video_id && v.has_file
                      ? "Your file on channels · YouTube on demand"
                      : v.youtube_video_id
                      ? `YouTube only${v.youtube_channel_title ? ` · ${v.youtube_channel_title}` : ""} · can\u2019t air on the main channel`
                      : v.replaced_youtube_id
                        ? "Your file (was YouTube)"
                        : v.uploaded_by && `by ${v.uploaded_by}`,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                {v.status === "scheduled" ? (
                  <p className="mt-1 text-[12px] text-itv-warn">
                    Hidden from viewers. {v.release_at ? `Goes out ${formatDateTime(v.release_at)}.` : "Waiting for someone to release it."}
                  </p>
                ) : null}
                {v.replacing_since ? (
                  <p className="mt-1 text-[12px] text-itv-warn">
                    Processing your file… YouTube keeps playing until it&rsquo;s ready.
                  </p>
                ) : null}
                {v.replace_error ? (
                  <p className="mt-1 text-[12px] text-itv-live">Your file couldn&rsquo;t be added: {v.replace_error}</p>
                ) : null}
                {v.status === "rejected" && v.rejection_reason ? (
                  <p className="mt-1 text-[12px] text-itv-live">Reason: {v.rejection_reason}</p>
                ) : null}
              </div>
              <Badge tone={s.tone}>{s.label}</Badge>
              {v.youtube_video_id && !v.has_file ? (
                <button
                  type="button"
                  onClick={() => void removeYouTube(v)}
                  className="text-[12px] text-itv-muted hover:text-itv-live"
                >
                  Remove
                </button>
              ) : null}
            </div>
          );
        })}
        {!videos.length && (
          <p className="p-4 text-sm text-itv-muted">
            {isLoading ? "Loading…" : "Nothing here yet. Upload a video or add one from YouTube to start programming."}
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
