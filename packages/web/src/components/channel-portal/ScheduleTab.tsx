"use client";
import { useMemo, useState } from "react";
import useSWR from "swr";
import { api, swrFetcher } from "@/lib/api";
import { useToast } from "@/components/ui/Toast";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { GoLiveStudio } from "@/components/schedule/GoLiveStudio";
import { LiveShowForm } from "@/components/schedule/LiveShowForm";
import { RepeatFields } from "@/components/schedule/RepeatFields";
import { ScheduleExtras } from "@/components/schedule/ScheduleExtras";
import { DayTimeline, SelectedBlock, type TimelineItem } from "@/components/schedule/DayTimeline";
import { repeatSlot, type RepeatMode } from "@/components/schedule/repeat";
import {
  apiError,
  fieldLabelClass,
  formatClock,
  formatLength,
  selectClass,
  toLocalDate,
  toLocalInput,
  type LibraryVideo,
} from "./shared";

interface Item {
  id: string;
  title: string;
  start_time: string;
  end_time: string;
  is_ad_break: boolean;
  is_live?: boolean;
}

const utcDate = (d: Date) => d.toISOString().slice(0, 10);

export function ScheduleTab({
  channelId,
  onChanged,
}: {
  channelId: string;
  /** Called after any change so the page header (scheduled-until) refreshes. */
  onChanged: () => void;
}) {
  const { toast } = useToast();
  const [date, setDate] = useState(toLocalDate(new Date()));

  // The API slices the schedule by UTC day. A local day can straddle two of
  // them, so load both and keep what actually starts on the chosen local day.
  const { dayStart, dayEnd, keys } = useMemo(() => {
    const start = new Date(`${date}T00:00:00`);
    const end = new Date(start.getTime() + 24 * 3600_000);
    const dates = Array.from(new Set([utcDate(start), utcDate(new Date(end.getTime() - 1))]));
    return {
      dayStart: start,
      dayEnd: end,
      keys: dates.map((d) => `/api/channels/${channelId}/schedule?date=${d}`),
    };
  }, [date, channelId]);

  const first = useSWR<{ items: Item[] }>(keys[0], swrFetcher, { shouldRetryOnError: false });
  const second = useSWR<{ items: Item[] }>(keys[1] ?? null, swrFetcher, {
    shouldRetryOnError: false,
  });
  const items = useMemo(() => {
    const all = [...(first.data?.items ?? []), ...(second.data?.items ?? [])];
    const seen = new Set<string>();
    return all
      .filter((it) => {
        const t = new Date(it.start_time).getTime();
        if (seen.has(it.id) || t < dayStart.getTime() || t >= dayEnd.getTime()) return false;
        seen.add(it.id);
        return true;
      })
      .sort((a, b) => a.start_time.localeCompare(b.start_time));
  }, [first.data, second.data, dayStart, dayEnd]);

  const refresh = () => {
    void first.mutate();
    void second.mutate();
    onChanged();
  };

  const { data: lib } = useSWR<{ items: LibraryVideo[] }>(
    `/api/portal/channels/${channelId}/library?status=ready&limit=100`,
    swrFetcher,
    { shouldRetryOnError: false }
  );
  const ready = (lib?.items ?? []).filter((v) => v.duration_seconds);
  const byId = useMemo(() => new Map(ready.map((v) => [v.id, v])), [ready]);

  // ── add one program: end time follows from the video's length ──
  const [videoId, setVideoId] = useState("");
  const [pStart, setPStart] = useState("");
  const [busyProgram, setBusyProgram] = useState(false);
  const picked = byId.get(videoId);
  const pEnd =
    picked && pStart
      ? new Date(new Date(pStart).getTime() + (picked.duration_seconds as number) * 1000)
      : null;

  const [pMode, setPMode] = useState<RepeatMode>("none");
  const [pUntil, setPUntil] = useState("");
  const [tick, setTick] = useState(0);
  const [studio, setStudio] = useState(false);
  const addProgram = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pEnd) return;
    setBusyProgram(true);
    try {
      const r = await api.post(`/api/channels/${channelId}/schedule`, {
        videoId,
        startTime: new Date(pStart).toISOString(),
        endTime: pEnd.toISOString(),
      });
      const more = await repeatSlot(r.data?.data?.item?.id, new Date(pStart), pMode, pUntil);
      toast({ title: "Program scheduled", description: more });
      setTick((t) => t + 1);
      // Line the next one up right after this one.
      setPStart(toLocalInput(pEnd));
      setVideoId("");
      refresh();
    } catch (err) {
      toast({
        title: "Couldn\u2019t schedule that",
        description: apiError(err, "Try again"),
        variant: "error",
      });
    } finally {
      setBusyProgram(false);
    }
  };

  // ── ad break ──
  const [aStart, setAStart] = useState("");
  const [aLength, setALength] = useState("60");
  const [busyAd, setBusyAd] = useState(false);
  const addAdBreak = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAd(true);
    try {
      const start = new Date(aStart);
      await api.post(`/api/channels/${channelId}/schedule`, {
        isAdBreak: true,
        startTime: start.toISOString(),
        endTime: new Date(start.getTime() + Number(aLength) * 1000).toISOString(),
      });
      toast({ title: "Ad break scheduled" });
      refresh();
    } catch (err) {
      toast({
        title: "Couldn\u2019t add the ad break",
        description: apiError(err, "Try again"),
        variant: "error",
      });
    } finally {
      setBusyAd(false);
    }
  };

  // ── auto-fill ──
  const [selected, setSelected] = useState<string[]>([]);
  const [fStart, setFStart] = useState("");
  const [fEnd, setFEnd] = useState("");
  const [fLoop, setFLoop] = useState(true);
  const [fShuffle, setFShuffle] = useState(false);
  const [fAdEvery, setFAdEvery] = useState("0");
  const [busyFill, setBusyFill] = useState(false);
  const toggle = (id: string) =>
    setSelected((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  const autoFill = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected.length) return;
    setBusyFill(true);
    try {
      const r = await api.post(`/api/channels/${channelId}/schedule/auto-fill`, {
        videoIds: selected,
        startTime: new Date(fStart).toISOString(),
        endTime: new Date(fEnd).toISOString(),
        loop: fLoop,
        shuffle: fShuffle,
        adBreakEveryMinutes: Number(fAdEvery),
      });
      const d = (r.data?.data ?? {}) as { programs?: number; adBreaks?: number };
      toast({
        title: `Scheduled ${d.programs ?? 0} programs`,
        description: d.adBreaks ? `plus ${d.adBreaks} ad breaks` : undefined,
      });
      setSelected([]);
      refresh();
    } catch (err) {
      toast({
        title: "Auto-fill didn\u2019t run",
        description: apiError(err, "Try again"),
        variant: "error",
      });
    } finally {
      setBusyFill(false);
    }
  };

  // ── remove ──
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const remove = async (id: string) => {
    setRemovingId(id);
    try {
      await api.delete(`/api/schedule/${id}`);
      refresh();
    } catch (err) {
      toast({
        title: "Couldn\u2019t remove it",
        description: apiError(err, "Programs that already started can\u2019t be removed"),
        variant: "error",
      });
    } finally {
      setRemovingId(null);
      setConfirmId(null);
    }
  };

  const now = Date.now();

  // ── timeline: pick a time, move a block ──
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectedItem = items.find((it) => it.id === selectedId) ?? null;
  const pickTime = (at: Date) => {
    const v = toLocalInput(at);
    setPStart(v);
    setAStart(v);
    setFStart(v);
    toast({ title: `Start time set to ${formatClock(at.toISOString())}`, description: "Choose what to schedule below." });
    document.getElementById("schedule-forms")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const move = async (it: TimelineItem, start: Date) => {
    try {
      await api.patch(`/api/schedule/${it.id}`, { startTime: start.toISOString() });
      toast({ title: `Moved to ${formatClock(start.toISOString())}` });
      refresh();
    } catch (err) {
      toast({ title: "Couldn\u2019t move it", description: apiError(err, "Try another time"), variant: "error" });
    }
  };

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <label className="block">
          <span className={fieldLabelClass}>Day</span>
          <input
            type="date"
            value={date}
            onChange={(e) => e.target.value && setDate(e.target.value)}
            className={selectClass}
          />
        </label>
        <p className="pb-2 text-[12px] text-itv-muted">
          Times are shown in your time zone.
        </p>
      </div>

      <div className="mb-6">
        <Button type="button" variant={studio ? "ghost" : undefined} onClick={() => setStudio((v) => !v)}>
          {studio ? "Close Go Live" : "Go live"}
        </Button>
        {studio ? (
          <div className="mt-4">
            <GoLiveStudio channelId={channelId} onChanged={() => { refresh(); setTick((t) => t + 1); }} />
          </div>
        ) : null}
      </div>

      <ScheduleExtras key={`${channelId}:${tick}`} channelId={channelId} date={date} onChanged={refresh} onPickDay={setDate} />

      <DayTimeline
        items={items}
        dayStart={dayStart}
        onPickTime={pickTime}
        onMove={move}
        onSelect={(it) => setSelectedId(it?.id ?? null)}
        selectedId={selectedId}
      />
      {selectedItem ? (
        <SelectedBlock
          item={selectedItem}
          onMove={move}
          onRemove={(it) => { void remove(it.id); setSelectedId(null); }}
          onClose={() => setSelectedId(null)}
        />
      ) : null}

      <details className="mb-8 border border-itv-border">
        <summary className="cursor-pointer px-4 py-2.5 text-[13px] font-bold">List view ({items.length})</summary>
        <div className="border-t border-itv-border">
        {items.map((it) => {
          const started = new Date(it.start_time).getTime() <= now;
          return (
            <div
              key={it.id}
              className="flex items-center justify-between gap-3 border-b border-itv-border px-4 py-2.5 text-[13px] last:border-b-0"
            >
              <div className="flex min-w-0 items-center gap-3">
                <span className="shrink-0 font-mono tabular-nums text-itv-muted">
                  {formatClock(it.start_time)}–{formatClock(it.end_time)}
                </span>
                <span
                  className={
                    it.is_ad_break ? "font-bold text-itv-accent" : "truncate font-medium"
                  }
                >
                  {it.is_ad_break ? "Ad break" : it.title}
                  {it.is_live ? <span className="ml-2 bg-itv-live px-1.5 py-0.5 text-[10px] font-bold uppercase text-white">Live</span> : null}
                </span>
              </div>
              {started ? (
                <span className="shrink-0 text-[11px] text-itv-faint">aired / on air</span>
              ) : confirmId === it.id ? (
                <button
                  onClick={() => remove(it.id)}
                  disabled={removingId === it.id}
                  className="shrink-0 text-[11px] font-bold text-itv-live disabled:opacity-40"
                >
                  {removingId === it.id ? "Removing…" : "Confirm remove?"}
                </button>
              ) : (
                <button
                  onClick={() => setConfirmId(it.id)}
                  className="shrink-0 text-[11px] text-itv-muted hover:text-itv-live"
                >
                  Remove
                </button>
              )}
            </div>
          );
        })}
        {!items.length && (
          <p className="p-4 text-sm text-itv-muted">
            Nothing scheduled for this day. The channel plays filler until you add programs.
          </p>
        )}
        </div>
      </details>

      {!ready.length && (
        <p className="mb-6 border border-itv-border bg-itv-surface p-4 text-sm text-itv-muted">
          Your library has no videos ready to air yet. Upload one and it will appear here
          once processing finishes.
        </p>
      )}

      <div id="schedule-forms" className="grid scroll-mt-24 gap-4 md:grid-cols-2">
        <form onSubmit={addProgram} className="space-y-3 border border-itv-border bg-itv-surface p-4">
          <h2 className="text-[13px] font-extrabold">Add a program</h2>
          <label className="block">
            <span className={fieldLabelClass}>Video</span>
            <select
              value={videoId}
              onChange={(e) => setVideoId(e.target.value)}
              required
              className={selectClass}
            >
              <option value="">Choose from your library…</option>
              {ready.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.title ?? "Untitled"} ({formatLength(v.duration_seconds)})
                </option>
              ))}
            </select>
          </label>
          <Input
            label="Starts"
            type="datetime-local"
            value={pStart}
            onChange={(e) => setPStart(e.target.value)}
            required
          />
          <RepeatFields mode={pMode} until={pUntil} onMode={setPMode} onUntil={setPUntil} />
          <p className="text-[12px] text-itv-muted">
            {pEnd
              ? `Ends ${pEnd.toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })} — set from the video\u2019s length.`
              : "The end time is set from the video\u2019s length."}
          </p>
          <Button type="submit" className="w-full" disabled={busyProgram || !pEnd}>
            {busyProgram ? "Adding…" : "Add program"}
          </Button>
        </form>

        <form onSubmit={addAdBreak} className="space-y-3 border border-itv-border bg-itv-surface p-4">
          <h2 className="text-[13px] font-extrabold">Add an ad break</h2>
          <Input
            label="Starts"
            type="datetime-local"
            value={aStart}
            onChange={(e) => setAStart(e.target.value)}
            required
          />
          <label className="block">
            <span className={fieldLabelClass}>Length</span>
            <select value={aLength} onChange={(e) => setALength(e.target.value)} className={selectClass}>
              <option value="30">30 seconds</option>
              <option value="60">1 minute</option>
              <option value="120">2 minutes</option>
              <option value="180">3 minutes</option>
            </select>
          </label>
          <p className="text-[12px] text-itv-muted">
            The network fills the break with ads when it airs.
          </p>
          <Button type="submit" variant="ghost" className="w-full" disabled={busyAd}>
            {busyAd ? "Adding…" : "Add ad break"}
          </Button>
        </form>

        <LiveShowForm channelId={channelId} onAdded={refresh} />
      </div>

      <form onSubmit={autoFill} className="mt-6 space-y-4 border border-itv-border bg-itv-surface p-4">
        <div>
          <h2 className="text-[13px] font-extrabold">Fill a block of time</h2>
          <p className="text-[12px] text-itv-muted">
            Pick videos and a window. They are placed back to back, around anything already
            scheduled.
          </p>
        </div>
        <div className="max-h-56 overflow-y-auto border border-itv-border">
          {ready.map((v) => (
            <label
              key={v.id}
              className="flex cursor-pointer items-center gap-3 border-b border-itv-border px-3 py-2 text-[13px] last:border-b-0 hover:bg-itv-hover"
            >
              <input
                type="checkbox"
                checked={selected.includes(v.id)}
                onChange={() => toggle(v.id)}
                className="accent-[var(--itv-accent)]"
              />
              <span className="flex-1 truncate">{v.title ?? "Untitled"}</span>
              <span className="font-mono text-[11px] tabular-nums text-itv-faint">
                {formatLength(v.duration_seconds)}
              </span>
            </label>
          ))}
          {!ready.length && <p className="p-3 text-sm text-itv-muted">No ready videos yet.</p>}
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Input label="From" type="datetime-local" value={fStart} onChange={(e) => setFStart(e.target.value)} required />
          <Input label="Until" type="datetime-local" value={fEnd} onChange={(e) => setFEnd(e.target.value)} required />
          <label className="block">
            <span className={fieldLabelClass}>Ad break every</span>
            <select value={fAdEvery} onChange={(e) => setFAdEvery(e.target.value)} className={selectClass}>
              <option value="0">No ad breaks</option>
              <option value="15">15 min</option>
              <option value="30">30 min</option>
              <option value="60">60 min</option>
            </select>
          </label>
          <div className="flex items-end gap-4 pb-1">
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input type="checkbox" checked={fLoop} onChange={(e) => setFLoop(e.target.checked)} className="accent-[var(--itv-accent)]" />
              Repeat to fill
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input type="checkbox" checked={fShuffle} onChange={(e) => setFShuffle(e.target.checked)} className="accent-[var(--itv-accent)]" />
              Shuffle
            </label>
          </div>
        </div>
        <Button type="submit" disabled={busyFill || !selected.length} isLoading={busyFill}>
          {busyFill
            ? "Scheduling…"
            : `Fill with ${selected.length} video${selected.length === 1 ? "" : "s"}`}
        </Button>
      </form>
    </div>
  );
}
