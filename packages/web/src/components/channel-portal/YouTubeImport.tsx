"use client";
import { useMemo, useState } from "react";
import { apiPost } from "@/lib/api";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import {
  apiError,
  formatLength,
  type YouTubeCandidate,
  type YouTubeLookupResult,
} from "./shared";

interface ImportResult {
  imported: number;
  skipped: Array<{ youtubeVideoId: string; title: string; reason: string }>;
  notFound: number;
}

/**
 * Add YouTube videos to a channel's library: paste a video, playlist or
 * channel link, pick what to bring in. Imported titles can be published
 * on demand and placed on the live schedule like any upload.
 */
export function YouTubeImport({
  channelId,
  open,
  onOpenChange,
  onImported,
}: {
  channelId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImported: () => void;
}) {
  const { toast } = useToast();
  const [url, setUrl] = useState("");
  const [looking, setLooking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<YouTubeLookupResult | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  // Only used when the server can't look lengths up (no YouTube API key).
  const [minutes, setMinutes] = useState<Record<string, string>>({});

  const selectable = useMemo(
    () => (result?.videos ?? []).filter((v) => v.embeddable && !v.alreadyInLibrary),
    [result]
  );

  const reset = () => {
    setUrl("");
    setResult(null);
    setPicked(new Set());
    setMinutes({});
    setError(null);
  };

  const lookup = async () => {
    if (!url.trim()) return;
    setLooking(true);
    setError(null);
    setResult(null);
    try {
      const r = await apiPost<YouTubeLookupResult>(
        `/api/portal/channels/${channelId}/youtube/lookup`,
        { url: url.trim() }
      );
      setResult(r);
      // A single video is the obvious choice; a list starts unticked.
      const ok = r.videos.filter((v) => v.embeddable && !v.alreadyInLibrary);
      setPicked(new Set(r.kind === "video" ? ok.map((v) => v.youtubeVideoId) : []));
    } catch (err) {
      setError(apiError(err, "Couldn't read that link"));
    } finally {
      setLooking(false);
    }
  };

  const lengthFor = (v: YouTubeCandidate): number | null => {
    if (v.durationSeconds) return v.durationSeconds;
    const m = Number(minutes[v.youtubeVideoId]);
    return Number.isFinite(m) && m > 0 ? Math.round(m * 60) : null;
  };

  const chosen = selectable.filter((v) => picked.has(v.youtubeVideoId));
  const missingLength = chosen.some((v) => !lengthFor(v));

  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const importChosen = async () => {
    setSaving(true);
    setError(null);
    try {
      const r = await apiPost<ImportResult>(
        `/api/portal/channels/${channelId}/youtube/import`,
        {
          videos: chosen.map((v) => ({
            youtubeVideoId: v.youtubeVideoId,
            ...(v.durationSeconds ? {} : { durationSeconds: lengthFor(v) ?? undefined }),
          })),
        }
      );
      const left = r.skipped.length + r.notFound;
      toast({
        title: r.imported === 1 ? "1 video added" : `${r.imported} videos added`,
        description: left ? `${left} couldn't be added.` : "They're ready to schedule.",
      });
      onImported();
      reset();
      onOpenChange(false);
    } catch (err) {
      setError(apiError(err, "Couldn't add those videos"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={(o) => {
        if (!o) reset();
        onOpenChange(o);
      }}
      title="Add from YouTube"
      className="max-w-2xl"
    >
      <p className="mb-4 text-[12px] text-itv-muted">
        Paste a link to a YouTube video, playlist or channel. Videos play through YouTube&apos;s
        player, so YouTube may show its own ads and your ad breaks don&apos;t run inside them.
      </p>

      <form
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void lookup();
        }}
      >
        <div className="min-w-0 flex-1">
          <Input
            label="YouTube link"
            placeholder="https://www.youtube.com/watch?v=…"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            autoFocus
          />
        </div>
        <Button type="submit" variant="subtle" disabled={looking || !url.trim()}>
          {looking ? "Looking…" : "Find"}
        </Button>
      </form>

      {error ? <p className="mt-3 text-[12px] text-itv-live">{error}</p> : null}

      {result ? (
        <div className="mt-4">
          <div className="mb-2 flex items-center justify-between gap-3">
            <p className="text-[12px] text-itv-muted">
              {result.kind === "video"
                ? "1 video"
                : `${result.videos.length} videos${result.sourceTitle ? ` from ${result.sourceTitle}` : ""}${
                    result.truncated ? " (newest shown)" : ""
                  }`}
            </p>
            {selectable.length > 1 ? (
              <button
                type="button"
                className="text-[12px] font-medium text-itv-accent"
                onClick={() =>
                  setPicked(
                    picked.size === selectable.length
                      ? new Set()
                      : new Set(selectable.map((v) => v.youtubeVideoId))
                  )
                }
              >
                {picked.size === selectable.length ? "Clear all" : "Select all"}
              </button>
            ) : null}
          </div>

          <div className="max-h-[46vh] overflow-y-auto border border-itv-border">
            {result.videos.map((v) => {
              const disabled = !v.embeddable || v.alreadyInLibrary;
              const checked = picked.has(v.youtubeVideoId);
              return (
                <label
                  key={v.youtubeVideoId}
                  className={`flex items-center gap-3 border-b border-itv-border px-3 py-2 last:border-b-0 ${
                    disabled ? "opacity-50" : "cursor-pointer"
                  }`}
                >
                  <input
                    type="checkbox"
                    className="h-4 w-4 shrink-0 accent-itv-accent"
                    checked={checked}
                    disabled={disabled}
                    onChange={() => toggle(v.youtubeVideoId)}
                  />
                  <div className="h-10 w-[72px] shrink-0 overflow-hidden bg-itv-surface2">
                    {v.thumbnailUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={v.thumbnailUrl} alt="" className="h-full w-full object-cover" />
                    ) : null}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{v.title}</p>
                    <p className="truncate text-[12px] text-itv-muted">
                      {v.alreadyInLibrary
                        ? "Already in your library"
                        : !v.embeddable
                          ? v.reason ?? "Can't be played here"
                          : [formatLength(v.durationSeconds), v.channelTitle]
                              .filter(Boolean)
                              .join(" · ")}
                    </p>
                  </div>
                  {result.needsDuration && checked && !v.durationSeconds ? (
                    <input
                      type="number"
                      min={1}
                      step="any"
                      inputMode="decimal"
                      aria-label={`Length of ${v.title} in minutes`}
                      placeholder="min"
                      value={minutes[v.youtubeVideoId] ?? ""}
                      onChange={(e) =>
                        setMinutes((m) => ({ ...m, [v.youtubeVideoId]: e.target.value }))
                      }
                      onClick={(e) => e.preventDefault()}
                      className="w-20 shrink-0 border border-itv-border bg-itv-surface2 px-2 py-1 text-sm outline-none focus:ring-1 focus:ring-itv-accent"
                    />
                  ) : null}
                </label>
              );
            })}
          </div>

          {result.needsDuration && chosen.length > 0 ? (
            <p className="mt-2 text-[12px] text-itv-muted">
              Enter each video&apos;s length in minutes. The schedule needs it to know when the
              next programme starts.
            </p>
          ) : null}

          <div className="mt-4 flex items-center justify-end gap-2">
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={saving || chosen.length === 0 || missingLength}
              onClick={() => void importChosen()}
            >
              {saving
                ? "Adding…"
                : chosen.length > 1
                  ? `Add ${chosen.length} videos`
                  : "Add to library"}
            </Button>
          </div>
        </div>
      ) : null}
    </Modal>
  );
}
