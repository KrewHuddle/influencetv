"use client";
import { useEffect, useMemo, useState } from "react";
import useSWR from "swr";
import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";
import { api, swrFetcher } from "@/lib/api";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { apiError, formatLength, selectClass, type LibraryVideo } from "./shared";

interface PlaylistItem {
  id: string;
  videoId: string;
  title: string | null;
  durationSeconds: number | null;
  thumbnailUrl: string | null;
  youtube: boolean;
  skipped: string | null;
}
interface PlaylistData {
  mode: "live" | "on_demand" | "playlist";
  breakSeconds: number;
  loopSeconds: number;
  now: { videoId: string; title: string; adBreak: boolean; nextTitle: string; remainingSeconds: number } | null;
  items: PlaylistItem[];
  auto?: { minSeconds: number; maxSeconds: number } | null;
}
/** A row being edited: `key` is only for React, the same video can repeat. */
interface Row extends Omit<PlaylistItem, "id"> {
  key: string;
}

const BREAKS = [
  { value: 0, label: "No ad breaks" },
  { value: 30, label: "30 seconds after each video" },
  { value: 60, label: "1 minute after each video" },
  { value: 120, label: "2 minutes after each video" },
];

const clock = (seconds: number) => {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m ${seconds % 60}s`;
};

let nextKey = 0;

/**
 * The playlist a playlist channel loops. Viewers all see the same moment and
 * cannot rewind; the order here is the order it plays, around the clock.
 */
export function PlaylistTab({ channelId, onChanged }: { channelId: string; onChanged?: () => void }) {
  const { toast } = useToast();
  const { data, isLoading, mutate } = useSWR<PlaylistData>(`/api/portal/channels/${channelId}/playlist`, swrFetcher, {
    revalidateOnFocus: false,
  });
  const { data: lib } = useSWR<{ items: LibraryVideo[]; total: number }>(
    `/api/portal/channels/${channelId}/library?status=ready&limit=100`,
    swrFetcher
  );

  const [rows, setRows] = useState<Row[] | null>(null);
  const [breakSeconds, setBreakSeconds] = useState(0);
  const [saving, setSaving] = useState(false);
  const [filter, setFilter] = useState("");

  // Load the saved list into the editor (and again after each save).
  useEffect(() => {
    if (!data) return;
    setRows(data.items.map((i) => ({ ...i, key: `r${nextKey++}` })));
    setBreakSeconds(data.breakSeconds);
  }, [data]);

  const saved = useMemo(() => (data ? data.items.map((i) => i.videoId).join(",") : ""), [data]);
  const dirty = rows !== null && data !== undefined && (rows.map((r) => r.videoId).join(",") !== saved || breakSeconds !== data.breakSeconds);

  const total = (rows ?? []).reduce((n, r) => n + (r.skipped ? 0 : (r.durationSeconds ?? 0) + breakSeconds), 0);
  const library = (lib?.items ?? []).filter((v) => !filter || (v.title ?? "").toLowerCase().includes(filter.toLowerCase()));

  const add = (v: LibraryVideo) =>
    setRows((r) => [
      ...(r ?? []),
      {
        key: `r${nextKey++}`,
        videoId: v.id,
        title: v.title,
        durationSeconds: v.duration_seconds,
        thumbnailUrl: v.thumbnail_url,
        youtube: Boolean(v.youtube_video_id),
        skipped: v.duration_seconds ? null : "Its length isn’t known yet",
      },
    ]);
  const move = (i: number, by: number) =>
    setRows((r) => {
      if (!r || i + by < 0 || i + by >= r.length) return r;
      const next = [...r];
      [next[i], next[i + by]] = [next[i + by], next[i]];
      return next;
    });
  const remove = (i: number) => setRows((r) => (r ?? []).filter((_, n) => n !== i));

  const save = async () => {
    if (!rows) return;
    setSaving(true);
    try {
      await api.put(`/api/portal/channels/${channelId}/playlist`, { videoIds: rows.map((r) => r.videoId), breakSeconds });
      toast({ title: "Playlist saved", description: "Viewers pick up the change within a minute." });
      await mutate();
      onChanged?.();
    } catch (err) {
      toast({ title: "Couldn’t save the playlist", description: apiError(err, "Try again."), variant: "error" });
    } finally {
      setSaving(false);
    }
  };

  if (isLoading || !rows) return <p className="text-sm text-itv-muted">Loading playlist…</p>;

  return (
    <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
      <section>
        <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-[15px] font-extrabold">Playlist</h2>
            <p className="mt-0.5 text-[13px] text-itv-muted">
              Plays top to bottom, then starts again. Everyone sees the same moment, with no rewind.
            </p>
          </div>
          <Button onClick={save} isLoading={saving} disabled={!dirty}>
            {dirty ? "Save playlist" : "Saved"}
          </Button>
        </div>

        {data?.auto ? (
          <p className="mb-3 border border-itv-accent-border bg-itv-accent-dim px-4 py-3 text-[13px]">
            This channel fills itself: every ready video from {Math.round(data.auto.minSeconds / 60)} to{" "}
            {Math.round(data.auto.maxSeconds / 60)} minutes long, from any channel, joins the end of the loop within an
            hour (except Premium and patron-only videos). You can reorder it; a video you take out comes back at the next
            update unless it no longer fits.
          </p>
        ) : null}
        {data?.mode === "playlist" && data.now ? (
          <p className="mb-3 border border-itv-border bg-itv-surface px-4 py-3 text-[13px]">
            <span className="mr-2 inline-block h-1.5 w-1.5 animate-live-pulse rounded-full bg-itv-live align-middle" />
            {data.now.adBreak ? "Ad break. Up next: " : "On now: "}
            <strong>{data.now.adBreak ? data.now.nextTitle : data.now.title}</strong>
            {!data.now.adBreak ? <span className="text-itv-muted"> · then {data.now.nextTitle}</span> : null}
          </p>
        ) : null}
        {data?.mode !== "playlist" ? (
          <p className="mb-3 border border-itv-gold-border bg-itv-gold-dim px-4 py-3 text-[13px]">
            This channel isn&apos;t a playlist channel yet. You can build the list now; it starts playing when the network switches the channel over.
          </p>
        ) : null}

        {rows.length === 0 ? (
          <p className="border border-dashed border-itv-border px-4 py-10 text-center text-sm text-itv-muted">
            Nothing in the playlist yet. Add videos from your library.
          </p>
        ) : (
          <ol className="divide-y divide-itv-border border border-itv-border">
            {rows.map((r, i) => (
              <li key={r.key} className="flex items-center gap-3 bg-itv-surface px-3 py-2.5">
                <span className="w-6 shrink-0 text-right font-mono text-[12px] tabular-nums text-itv-faint">{i + 1}</span>
                <div className="relative h-10 w-[71px] shrink-0 overflow-hidden bg-itv-surface2">
                  {r.thumbnailUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={r.thumbnailUrl} alt="" className="h-full w-full object-cover" />
                  ) : null}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-semibold">{r.title ?? "Untitled"}</p>
                  <p className={`text-[12px] ${r.skipped ? "text-itv-live" : "text-itv-muted"}`}>
                    {r.skipped ? `Skipped: ${r.skipped}` : `${formatLength(r.durationSeconds)}${r.youtube ? " · YouTube" : ""}`}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <IconBtn label={`Move ${r.title ?? "video"} up`} onClick={() => move(i, -1)} disabled={i === 0}><ArrowUp size={15} /></IconBtn>
                  <IconBtn label={`Move ${r.title ?? "video"} down`} onClick={() => move(i, 1)} disabled={i === rows.length - 1}><ArrowDown size={15} /></IconBtn>
                  <IconBtn label={`Remove ${r.title ?? "video"}`} onClick={() => remove(i)}><X size={15} /></IconBtn>
                </div>
              </li>
            ))}
          </ol>
        )}

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-itv-muted">Ad breaks</span>
            <select value={breakSeconds} onChange={(e) => setBreakSeconds(Number(e.target.value))} className={selectClass}>
              {BREAKS.map((b) => (
                <option key={b.value} value={b.value}>{b.label}</option>
              ))}
            </select>
          </label>
          <div>
            <span className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-itv-muted">One full pass</span>
            <p className="py-2 font-mono text-[15px] font-bold tabular-nums">{total > 0 ? clock(total) : "—"}</p>
          </div>
        </div>
        <p className="mt-2 text-[12px] text-itv-faint">
          During a break, viewers see ads when there are any to show, then &ldquo;Up next&rdquo;. Saving a change can move the channel to a different point in the list.
        </p>
      </section>

      <section>
        <h2 className="text-[15px] font-extrabold">Library</h2>
        <p className="mb-3 mt-0.5 text-[13px] text-itv-muted">Ready videos. Add one as many times as you like.</p>
        <input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filter by title"
          aria-label="Filter library by title"
          className="mb-3 w-full border border-itv-border bg-itv-surface2 px-3 py-2 text-sm outline-none focus:ring-1 focus:ring-itv-accent"
        />
        {library.length === 0 ? (
          <p className="border border-dashed border-itv-border px-4 py-8 text-center text-sm text-itv-muted">
            {lib ? "No ready videos. Upload or add YouTube links in the Library tab." : "Loading…"}
          </p>
        ) : (
          <ul className="max-h-[520px] divide-y divide-itv-border overflow-y-auto border border-itv-border">
            {library.map((v) => (
              <li key={v.id} className="flex items-center gap-3 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-semibold">{v.title ?? "Untitled"}</p>
                  <p className="text-[12px] text-itv-muted">
                    {formatLength(v.duration_seconds) || "Length unknown"}
                    {v.youtube_video_id ? " · YouTube" : ""}
                  </p>
                </div>
                <button
                  onClick={() => add(v)}
                  aria-label={`Add ${v.title ?? "video"} to the playlist`}
                  className="flex shrink-0 items-center gap-1 border border-itv-border px-2.5 py-1.5 text-[11px] font-bold uppercase tracking-[1px] hover:bg-itv-hover"
                >
                  <Plus size={13} /> Add
                </button>
              </li>
            ))}
          </ul>
        )}
        {lib && lib.total > lib.items.length ? (
          <p className="mt-2 text-[12px] text-itv-faint">Showing the newest {lib.items.length} of {lib.total}.</p>
        ) : null}
      </section>
    </div>
  );
}

function IconBtn({ label, children, ...props }: { label: string } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      aria-label={label}
      title={label}
      className="grid h-8 w-8 place-items-center border border-itv-border text-itv-muted hover:bg-itv-hover hover:text-itv-text disabled:opacity-30"
      {...props}
    >
      {children}
    </button>
  );
}
