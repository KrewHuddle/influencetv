"use client";
import { useState } from "react";
import useSWR from "swr";
import { api, swrFetcher } from "@/lib/api";
import { useToast } from "@/components/ui/Toast";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { LiveShowForm } from "@/components/schedule/LiveShowForm";
import { useReadyVideos, VideoSearch } from "@/components/schedule/readyVideos";
import { RepeatFields } from "@/components/schedule/RepeatFields";
import { ScheduleExtras } from "@/components/schedule/ScheduleExtras";
import { DayTimeline, SelectedBlock, type TimelineItem } from "@/components/schedule/DayTimeline";
import { addDays, localDay, repeatSlot, ymd, type RepeatMode } from "@/components/schedule/repeat";

interface Channel { id: string; name: string }
interface Item {
  id: string; title: string; start_time: string; end_time: string;
  is_ad_break: boolean; is_live?: boolean; is_filler: boolean; video_id: string | null;
}

const today = () => ymd(new Date());
const iso = (local: string) => (local ? new Date(local).toISOString() : "");
const hm = (s: string) => new Date(s).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

export default function AdminSchedulePage() {
  const { toast } = useToast();
  const { data: chData } = useSWR<{ channels: Channel[] }>("/api/admin/channels", swrFetcher, { shouldRetryOnError: false });
  const channels = chData?.channels ?? [];
  const [channelId, setChannelId] = useState("");
  const [date, setDate] = useState(today());
  const active = channelId || channels[0]?.id || "";

  const { data: schData, mutate } = useSWR<{ items: Item[] }>(
    // The viewer's own day, not the UTC day.
    active ? `/api/channels/${active}/schedule?from=${localDay(date).toISOString()}&to=${addDays(localDay(date), 1).toISOString()}` : null,
    swrFetcher,
    { shouldRetryOnError: false }
  );

  const [videoId, setVideoId] = useState("");
  const [pStart, setPStart] = useState("");
  const [pEnd, setPEnd] = useState("");
  const [aStart, setAStart] = useState("");
  const [aEnd, setAEnd] = useState("");
  const [pMode, setPMode] = useState<RepeatMode>("none");
  const [pUntil, setPUntil] = useState("");
  const [aMode, setAMode] = useState<RepeatMode>("none");
  const [aUntil, setAUntil] = useState("");
  const [tick, setTick] = useState(0);
  const [busyProgram, setBusyProgram] = useState(false);
  const [busyAdBreak, setBusyAdBreak] = useState(false);
  const [confirmDelId, setConfirmDelId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Auto-fill
  const [selected, setSelected] = useState<string[]>([]);
  // Each picker has its own search, so one doesn't change the other's list.
  const programPick = useReadyVideos(videoId ? [videoId] : []);
  const fillPick = useReadyVideos(selected);
  const [fStart, setFStart] = useState("");
  const [fEnd, setFEnd] = useState("");
  const [fLoop, setFLoop] = useState(true);
  const [fShuffle, setFShuffle] = useState(false);
  const [fReplace, setFReplace] = useState(false);
  const [fAdEvery, setFAdEvery] = useState("0");
  const [fMidroll, setFMidroll] = useState("12");
  const [fAdLen, setFAdLen] = useState("90");
  const [busyFill, setBusyFill] = useState(false);

  const toggleSel = (id: string) =>
    setSelected((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  const autoFill = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected.length) return;
    setBusyFill(true);
    try {
      const r = await api.post(`/api/channels/${active}/schedule/auto-fill`, {
        videoIds: selected,
        startTime: iso(fStart),
        endTime: iso(fEnd),
        loop: fLoop,
        shuffle: fShuffle,
        adBreakEveryMinutes: Number(fAdEvery),
        adBreakDurationSeconds: Number(fAdLen),
        midrollEveryMinutes: Number(fAdEvery) > 0 ? Number(fMidroll) : 0,
        replace: fReplace,
      });
      const d = r.data?.data ?? {};
      toast({
        title: `Scheduled ${d.programs ?? 0} programs`,
        description: d.adBreaks ? `+ ${d.adBreaks} ad breaks` : undefined,
      });
      setSelected([]);
      void mutate(); setTick((t) => t + 1);
    } catch (err) {
      const msg = (err as { response?: { data?: { error?: { message?: string } } } })
        ?.response?.data?.error?.message;
      toast({ title: "Auto-fill failed", description: msg ?? "Try again", variant: "error" });
    } finally {
      setBusyFill(false);
    }
  };

  const addProgram = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyProgram(true);
    try {
      const r = await api.post(`/api/channels/${active}/schedule`, { videoId, startTime: iso(pStart), endTime: iso(pEnd) });
      const more = await repeatSlot(r.data?.data?.item?.id, new Date(pStart), pMode, pUntil);
      toast({ title: "Program scheduled", description: more });
      setVideoId(""); void mutate(); setTick((t) => t + 1);
    } catch {
      toast({ title: "Failed (overlap or video not ready)", variant: "error" });
    } finally {
      setBusyProgram(false);
    }
  };
  const addAdBreak = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAdBreak(true);
    try {
      const r = await api.post(`/api/channels/${active}/schedule`, { isAdBreak: true, startTime: iso(aStart), endTime: iso(aEnd) });
      const more = await repeatSlot(r.data?.data?.item?.id, new Date(aStart), aMode, aUntil);
      toast({ title: "Ad break scheduled", description: more });
      void mutate(); setTick((t) => t + 1);
    } catch {
      toast({ title: "Failed (overlap)", variant: "error" });
    } finally {
      setBusyAdBreak(false);
    }
  };
  const del = async (id: string) => {
    setDeletingId(id);
    try {
      await api.delete(`/api/schedule/${id}`);
      void mutate(); setTick((t) => t + 1);
    } catch {
      toast({ title: "Only future items can be removed", variant: "error" });
    } finally {
      setDeletingId(null);
      setConfirmDelId(null);
    }
  };

  const items = schData?.items ?? [];

  // ── timeline: pick a time, move a block ──
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectedItem = items.find((it) => it.id === selectedId) ?? null;
  const localInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  const pickTime = (at: Date) => {
    const v = localInput(at);
    setPStart(v);
    setAStart(v);
    setFStart(v);
    toast({ title: `Start time set to ${hm(at.toISOString())}`, description: "Choose what to schedule below." });
    document.getElementById("schedule-forms")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const move = async (it: TimelineItem, start: Date) => {
    try {
      await api.patch(`/api/schedule/${it.id}`, { startTime: start.toISOString() });
      toast({ title: `Moved to ${hm(start.toISOString())}` });
      void mutate();
      setTick((t) => t + 1);
    } catch (err) {
      const msg = (err as { response?: { data?: { error?: { message?: string } } } }).response?.data?.error?.message;
      toast({ title: "Couldn\u2019t move it", description: msg ?? "Try another time", variant: "error" });
    }
  };

  return (
    <div className="px-6 py-6">
      <h1 className="mb-1 text-[22px] font-black">Programming</h1>
      <p className="mb-5 text-[12px] text-itv-muted">Schedule programs, live shows and ad breaks per channel. Times are in your time zone. Ad breaks are filled by the ad engine when they air.</p>

      <div className="mb-5 flex flex-wrap gap-3">
        <select value={active} onChange={(e) => setChannelId(e.target.value)} className="border border-itv-border bg-itv-surface2 px-3 py-2 text-sm outline-none focus:ring-1 focus:ring-itv-accent">
          {channels.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="border border-itv-border bg-itv-surface2 px-3 py-2 text-sm outline-none focus:ring-1 focus:ring-itv-accent" />
      </div>

      <DayTimeline
        items={items}
        dayStart={localDay(date)}
        onPickTime={pickTime}
        onMove={move}
        onSelect={(it) => setSelectedId(it?.id ?? null)}
        selectedId={selectedId}
      />
      {selectedItem ? (
        <SelectedBlock
          item={selectedItem}
          onMove={move}
          onRemove={(it) => { void del(it.id); setSelectedId(null); }}
          onClose={() => setSelectedId(null)}
        />
      ) : null}

      <details className="mb-8 border border-itv-border">
        <summary className="cursor-pointer px-4 py-2.5 text-[13px] font-bold">List view ({items.length})</summary>
        <div className="border-t border-itv-border">
        {items.map((it) => (
          <div key={it.id} className="flex items-center justify-between border-b border-itv-border px-4 py-2.5 text-[13px] last:border-b-0">
            <div className="flex items-center gap-3">
              <span className="font-mono text-itv-muted">{hm(it.start_time)}–{hm(it.end_time)}</span>
              <span className={it.is_ad_break ? "flex items-center gap-1.5 font-bold text-itv-accent" : "font-medium"}>
                {it.is_ad_break ? (
                  <>
                    <span className="inline-block h-1.5 w-1.5 rounded-full bg-itv-live" aria-hidden />
                    AD BREAK
                  </>
                ) : it.is_live ? (
                  <>
                    <span className="bg-itv-live px-1.5 py-0.5 text-[10px] font-bold uppercase text-white">Live</span> {it.title}
                  </>
                ) : (
                  it.title
                )}
              </span>
            </div>
            {confirmDelId === it.id ? (
              <button
                onClick={() => del(it.id)}
                disabled={deletingId === it.id}
                className="text-[11px] font-bold text-itv-live disabled:pointer-events-none disabled:opacity-40"
              >
                {deletingId === it.id ? "Removing…" : "Confirm remove?"}
              </button>
            ) : (
              <button
                onClick={() => setConfirmDelId(it.id)}
                className="text-[11px] text-itv-muted hover:text-itv-live"
              >
                remove
              </button>
            )}
          </div>
        ))}
        {!items.length && <p className="p-4 text-sm text-itv-muted">Nothing scheduled for this day.</p>}
        </div>
      </details>

      {active ? (
        <ScheduleExtras key={`${active}:${tick}`} channelId={active} date={date} onChanged={() => void mutate()} onPickDay={setDate} />
      ) : null}

      <div id="schedule-forms" className="grid scroll-mt-24 gap-4 md:grid-cols-2">
        <form onSubmit={addProgram} className="space-y-3 border border-itv-border bg-itv-surface p-4">
          <h2 className="text-[13px] font-extrabold">Schedule Program</h2>
          <VideoSearch value={programPick.text} onChange={programPick.setText} note={programPick.note} />
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-itv-muted">Video</span>
            <select value={videoId} onChange={(e) => setVideoId(e.target.value)} required className="w-full border border-itv-border bg-itv-surface2 px-3 py-2 text-sm outline-none focus:ring-1 focus:ring-itv-accent">
              <option value="">Select a ready video…</option>
              {programPick.videos.map((v) => <option key={v.id} value={v.id}>{v.title}</option>)}
            </select>
          </label>
          <Input label="Start" type="datetime-local" value={pStart} onChange={(e) => setPStart(e.target.value)} required />
          <Input label="End" type="datetime-local" value={pEnd} onChange={(e) => setPEnd(e.target.value)} required />
          <RepeatFields mode={pMode} until={pUntil} onMode={setPMode} onUntil={setPUntil} />
          <Button type="submit" className="w-full" disabled={busyProgram}>
            {busyProgram ? "Adding…" : "Add Program"}
          </Button>
        </form>
        <form onSubmit={addAdBreak} className="space-y-3 border border-itv-border bg-itv-surface p-4">
          <h2 className="text-[13px] font-extrabold">Schedule Ad Break</h2>
          <Input label="Start" type="datetime-local" value={aStart} onChange={(e) => setAStart(e.target.value)} required />
          <Input label="End" type="datetime-local" value={aEnd} onChange={(e) => setAEnd(e.target.value)} required />
          <RepeatFields mode={aMode} until={aUntil} onMode={setAMode} onUntil={setAUntil} />
          <Button type="submit" variant="ghost" className="w-full" disabled={busyAdBreak}>
            {busyAdBreak ? "Adding…" : "Add Ad Break"}
          </Button>
        </form>
        {active ? <LiveShowForm channelId={active} onAdded={() => { void mutate(); setTick((t) => t + 1); }} /> : null}
      </div>

      {/* Auto-fill: playlist scheduling */}
      <form onSubmit={autoFill} className="mt-6 space-y-4 border border-itv-border bg-itv-surface p-4">
        <div>
          <h2 className="text-[13px] font-extrabold">Auto-fill from playlist</h2>
          <p className="text-[12px] text-itv-muted">Pick videos, set a window — programs are placed back-to-back around existing blocks.</p>
        </div>
        <VideoSearch value={fillPick.text} onChange={fillPick.setText} note={fillPick.note} />
        <div className="max-h-56 overflow-y-auto border border-itv-border">
          {fillPick.videos.map((v) => (
            <label key={v.id} className="flex cursor-pointer items-center gap-3 border-b border-itv-border px-3 py-2 text-[13px] last:border-b-0 hover:bg-itv-hover">
              <input type="checkbox" checked={selected.includes(v.id)} onChange={() => toggleSel(v.id)} className="accent-[var(--itv-accent)]" />
              <span className="flex-1 truncate">{v.title}</span>
              {v.duration_seconds ? (
                <span className="font-mono text-[11px] tabular-nums text-itv-faint">{Math.round(v.duration_seconds / 60)} min</span>
              ) : null}
            </label>
          ))}
          {!fillPick.videos.length && !fillPick.note && <p className="p-3 text-sm text-itv-muted">No ready videos yet — upload some first.</p>}
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Input label="Start" type="datetime-local" value={fStart} onChange={(e) => setFStart(e.target.value)} required />
          <Input label="End" type="datetime-local" value={fEnd} onChange={(e) => setFEnd(e.target.value)} required />
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-itv-muted">Ad break every</span>
            <select value={fAdEvery} onChange={(e) => setFAdEvery(e.target.value)} className="w-full border border-itv-border bg-itv-surface2 px-3 py-2 text-sm outline-none focus:ring-1 focus:ring-itv-accent">
              <option value="0">Off</option>
              <option value="15">15 min</option>
              <option value="30">30 min</option>
              <option value="60">60 min</option>
            </select>
          </label>
          {fAdEvery !== "0" && (
            <>
              <label className="block">
                <span className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-itv-muted">Breaks inside long shows</span>
                <select value={fMidroll} onChange={(e) => setFMidroll(e.target.value)} className="w-full border border-itv-border bg-itv-surface2 px-3 py-2 text-sm outline-none focus:ring-1 focus:ring-itv-accent">
                  <option value="0">Off</option>
                  <option value="10">About every 10 min</option>
                  <option value="12">About every 12 min</option>
                  <option value="15">About every 15 min</option>
                </select>
              </label>
              <label className="block">
                <span className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-itv-muted">Break length</span>
                <select value={fAdLen} onChange={(e) => setFAdLen(e.target.value)} className="w-full border border-itv-border bg-itv-surface2 px-3 py-2 text-sm outline-none focus:ring-1 focus:ring-itv-accent">
                  <option value="60">1 min</option>
                  <option value="90">1 min 30 s</option>
                  <option value="120">2 min</option>
                </select>
              </label>
            </>
          )}
          <div className="flex items-end gap-4 pb-1">
            <label className="flex cursor-pointer items-center gap-2 text-sm text-itv-text">
              <input type="checkbox" checked={fLoop} onChange={(e) => setFLoop(e.target.checked)} className="accent-[var(--itv-accent)]" /> Loop
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-sm text-itv-text">
              <input type="checkbox" checked={fShuffle} onChange={(e) => setFShuffle(e.target.checked)} className="accent-[var(--itv-accent)]" /> Shuffle
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-sm text-itv-text" title="Take out programs in this window that haven't started yet (live shows stay), then fill it">
              <input type="checkbox" checked={fReplace} onChange={(e) => setFReplace(e.target.checked)} className="accent-[var(--itv-accent)]" /> Replace what&apos;s there
            </label>
          </div>
        </div>
        <Button type="submit" disabled={busyFill || !selected.length} isLoading={busyFill}>
          {busyFill ? "Scheduling…" : `Auto-fill ${selected.length} video${selected.length === 1 ? "" : "s"}`}
        </Button>
      </form>
    </div>
  );
}
