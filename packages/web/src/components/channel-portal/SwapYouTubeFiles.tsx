"use client";
import { useMemo, useRef, useState } from "react";
import { uploadVideo } from "@/lib/videoUpload";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { ProgressBar } from "@/components/ui/ProgressBar";
import { apiError, type LibraryVideo } from "./shared";

/**
 * Add original files to YouTube titles: pick the files, check which
 * YouTube video each one is for (matched by name), upload. Each video keeps its
 * place in the schedule, shows and playlists; YouTube keeps playing until
 * its file is ready.
 */

interface Row {
  file: File;
  videoId: string; // "" = not matched
  state: "waiting" | "uploading" | "done" | "failed";
  progress: number;
  error?: string;
}

const STOP = new Set(["the", "a", "an", "and", "of", "to", "in", "on", "for", "is", "it", "with", "your", "you", "i", "my", "ep", "episode", "mp4", "mov", "final", "export", "v2", "v3"]);

const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/\.[a-z0-9]{2,4}$/, "") // file extension
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((w) => w.length > 1 && !STOP.has(w));

/** Best video for each file: shared words, weighted so words every title has (the show name) count little. */
function matchFiles(files: File[], videos: LibraryVideo[]): string[] {
  const docs = videos.map((v) => new Set(words(v.title ?? "")));
  const df = new Map<string, number>();
  docs.forEach((d) => d.forEach((w) => df.set(w, (df.get(w) ?? 0) + 1)));
  const idf = (w: string) => Math.log((docs.length + 1) / ((df.get(w) ?? 0) + 1)) + 0.1;
  const used = new Set<string>();
  return files.map((f) => {
    const fw = new Set(words(f.name));
    let best = "";
    let bestScore = 0;
    videos.forEach((v, i) => {
      if (used.has(v.id)) return;
      let shared = 0;
      let all = 0;
      new Set([...fw, ...docs[i]]).forEach((w) => {
        const wt = idf(w);
        all += wt;
        if (fw.has(w) && docs[i].has(w)) shared += wt;
      });
      const score = all ? shared / all : 0;
      if (score > bestScore) {
        bestScore = score;
        best = v.id;
      }
    });
    if (bestScore < 0.2) return "";
    used.add(best);
    return best;
  });
}

export function SwapYouTubeFiles({
  open,
  onOpenChange,
  videos,
  onDone,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  /** The channel's YouTube titles. */
  videos: LibraryVideo[];
  onDone: () => void;
}) {
  const [rows, setRows] = useState<Row[]>([]);
  const [running, setRunning] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const byId = useMemo(() => new Map(videos.map((v) => [v.id, v])), [videos]);

  const pick = (list: FileList | null) => {
    if (!list?.length) return;
    const files = Array.from(list);
    const ids = matchFiles(files, videos);
    setRows(files.map((file, i) => ({ file, videoId: ids[i], state: "waiting", progress: 0 })));
  };

  const patch = (i: number, p: Partial<Row>) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...p } : x)));

  const start = async () => {
    setRunning(true);
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (!r.videoId || r.state === "done") continue;
      patch(i, { state: "uploading", progress: 0, error: undefined });
      try {
        await uploadVideo(
          r.file,
          { replaceVideoId: r.videoId, title: byId.get(r.videoId)?.title ?? r.file.name },
          (progress) => patch(i, { progress })
        );
        patch(i, { state: "done", progress: 100 });
      } catch (err) {
        patch(i, { state: "failed", error: apiError(err, "Upload failed — check your connection.") });
      }
    }
    setRunning(false);
    onDone();
  };

  const chosen = rows.filter((r) => r.videoId).map((r) => r.videoId);
  const dupes = new Set(chosen.filter((id, i) => chosen.indexOf(id) !== i));
  const ready = rows.filter((r) => r.videoId && r.state !== "done").length;
  const finished = rows.length > 0 && rows.every((r) => r.state === "done" || !r.videoId);

  return (
    <Modal
      open={open}
      onOpenChange={(o) => {
        if (!running) {
          onOpenChange(o);
          if (!o) setRows([]);
        }
      }}
      title="Add the original files to your YouTube videos"
      className="max-w-3xl"
    >
      <p className="mb-4 text-sm text-itv-muted">
        Pick the original video files from your computer. Each one is matched to its YouTube video
        by name. Channels then air your file — smooth on TVs — while on-demand viewers still watch on
        YouTube, so those views keep counting there. The main channel only airs videos with a file.
      </p>

      <input
        ref={input}
        type="file"
        accept="video/mp4,video/quicktime,video/x-matroska,video/x-msvideo,.mp4,.mov,.mkv,.avi"
        multiple
        hidden
        onChange={(e) => {
          pick(e.target.files);
          e.target.value = "";
        }}
      />

      {!rows.length ? (
        <Button onClick={() => input.current?.click()} disabled={!videos.length}>
          {videos.length ? "Choose files" : "Every YouTube video already has its file"}
        </Button>
      ) : (
        <>
          <div className="max-h-[50vh] overflow-y-auto border border-itv-border">
            {rows.map((r, i) => (
              <div key={`${r.file.name}-${i}`} className="border-b border-itv-border px-3 py-2 last:border-b-0">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="min-w-0 flex-1 truncate text-sm" title={r.file.name}>
                    {r.file.name}{" "}
                    <span className="text-[12px] text-itv-muted">({(r.file.size / 1e9).toFixed(2)} GB)</span>
                  </p>
                  <span className="text-[12px] text-itv-muted">for</span>
                  <select
                    className="max-w-[320px] flex-1 border border-itv-border bg-itv-surface2 px-2 py-1 text-sm"
                    value={r.videoId}
                    disabled={running || r.state === "done"}
                    onChange={(e) => patch(i, { videoId: e.target.value })}
                  >
                    <option value="">— Skip this file —</option>
                    {videos.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.title}
                      </option>
                    ))}
                  </select>
                </div>
                {dupes.has(r.videoId) ? (
                  <p className="mt-1 text-[12px] text-itv-live">Two files are set for the same video.</p>
                ) : null}
                {r.state === "uploading" ? <ProgressBar value={r.progress} className="mt-2" /> : null}
                {r.state === "done" ? <p className="mt-1 text-[12px] text-itv-success">Uploaded — processing now.</p> : null}
                {r.state === "failed" ? <p className="mt-1 text-[12px] text-itv-live">{r.error}</p> : null}
                {!r.videoId && r.state === "waiting" ? (
                  <p className="mt-1 text-[12px] text-itv-muted">No match found — pick its YouTube video, or skip it.</p>
                ) : null}
              </div>
            ))}
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <Button variant="subtle" size="sm" disabled={running} onClick={() => input.current?.click()}>
              Choose different files
            </Button>
            {finished ? (
              <Button onClick={() => onOpenChange(false)}>Done</Button>
            ) : (
              <Button onClick={() => void start()} disabled={running || !ready || dupes.size > 0}>
                {running ? "Uploading… keep this tab open" : `Upload ${ready} file${ready === 1 ? "" : "s"}`}
              </Button>
            )}
          </div>
        </>
      )}
    </Modal>
  );
}
