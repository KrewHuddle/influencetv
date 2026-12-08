"use client";
import { useEffect, useMemo, useState } from "react";
import useSWR from "swr";
import { api, swrFetcher } from "@/lib/api";
import { useToast } from "@/components/ui/Toast";
import { Button } from "@/components/ui/Button";
import { addDays, localDay, ymd } from "./repeat";

interface Item {
  id: string;
  title: string;
  start_time: string;
  end_time: string;
  is_ad_break: boolean;
  is_live?: boolean;
}

const select =
  "h-10 border border-itv-border bg-itv-surface2 px-3 text-sm text-itv-text outline-none focus:border-itv-muted";
const HOUR = 26; // px per hour in the week grid
const clock = (d: Date) => d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** Start of the week (Sunday) containing a local day. */
const weekStart = (d: Date) => addDays(new Date(d.getFullYear(), d.getMonth(), d.getDate()), -d.getDay());

/**
 * Tools that sit beside a channel's day schedule: take a break during a live
 * show, copy the day's lineup to other days, and a week-at-a-glance grid.
 */
export function ScheduleExtras(props: { channelId: string; date: string; onChanged: () => void; onPickDay: (ymd: string) => void }) {
  const { channelId, date, onChanged, onPickDay } = props;
  const { toast } = useToast();
  const day = localDay(date);
  const start = weekStart(day);
  const { data, mutate } = useSWR<{ items: Item[] }>(
    channelId ? `/api/channels/${channelId}/schedule?from=${start.toISOString()}&to=${addDays(start, 7).toISOString()}` : null,
    swrFetcher,
    { shouldRetryOnError: false, refreshInterval: 30_000 }
  );
  const items = useMemo(() => data?.items ?? [], [data]);
  const refresh = () => {
    void mutate();
    onChanged();
  };

  // ── take a break now ──
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(t);
  }, []);
  const onAir = items.find((i) => i.is_live && +new Date(i.start_time) <= now && +new Date(i.end_time) > now);
  const [breakLen, setBreakLen] = useState("60");
  const [breakBusy, setBreakBusy] = useState(false);
  const takeBreak = async () => {
    setBreakBusy(true);
    try {
      await api.post(`/api/channels/${channelId}/break-now`, { seconds: Number(breakLen) });
      toast({ title: "Going to break", description: "The show returns on its own when the break ends." });
    } catch {
      toast({ title: "Couldn’t start the break", description: "A break needs a live show on air.", variant: "error" });
    } finally {
      setBreakBusy(false);
    }
  };

  // ── copy this day ──
  const [copyTo, setCopyTo] = useState<"next" | "week" | "weekdays">("next");
  const [copyBusy, setCopyBusy] = useState(false);
  const copyDay = async () => {
    const targets =
      copyTo === "next"
        ? [addDays(day, 1)]
        : Array.from({ length: 7 }, (_, i) => addDays(day, i + 1)).filter(
            (d) => copyTo === "week" || (d.getDay() !== 0 && d.getDay() !== 6)
          );
    setCopyBusy(true);
    try {
      const r = await api.post(`/api/channels/${channelId}/schedule/copy-day`, {
        from: day.toISOString(),
        targets: targets.map((d) => d.toISOString()),
      });
      const { created = 0, skipped = 0 } = r.data?.data ?? {};
      toast({
        title: `Copied ${created} slot${created === 1 ? "" : "s"}`,
        description: skipped ? `${skipped} skipped: that time was already taken or has passed.` : undefined,
      });
      refresh();
    } catch (err) {
      const msg = (err as { response?: { data?: { error?: { message?: string } } } }).response?.data?.error?.message;
      toast({ title: "Couldn’t copy the day", description: msg ?? "Try again", variant: "error" });
    } finally {
      setCopyBusy(false);
    }
  };

  // ── week grid ──
  const [open, setOpen] = useState(true);
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));

  return (
    <div className="mb-8 space-y-4">
      {onAir ? (
        <div className="flex flex-wrap items-center gap-3 border border-itv-live bg-itv-surface p-4">
          <span className="bg-itv-live px-1.5 py-0.5 text-[10px] font-bold uppercase text-white">Live now</span>
          <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">{onAir.title}</span>
          <select value={breakLen} onChange={(e) => setBreakLen(e.target.value)} className={select} aria-label="Break length">
            <option value="30">30 seconds</option>
            <option value="60">1 minute</option>
            <option value="90">1 min 30</option>
            <option value="120">2 minutes</option>
            <option value="180">3 minutes</option>
          </select>
          <Button type="button" onClick={takeBreak} disabled={breakBusy}>
            {breakBusy ? "Starting…" : "Take a break now"}
          </Button>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-3 border border-itv-border bg-itv-surface p-4">
        <span className="text-[13px] font-extrabold">Copy this day&rsquo;s lineup to</span>
        <select value={copyTo} onChange={(e) => setCopyTo(e.target.value as typeof copyTo)} className={select}>
          <option value="next">the next day</option>
          <option value="week">the next 7 days</option>
          <option value="weekdays">weekdays in the next 7 days</option>
        </select>
        <Button type="button" variant="ghost" onClick={copyDay} disabled={copyBusy}>
          {copyBusy ? "Copying…" : "Copy"}
        </Button>
        <span className="text-[12px] text-itv-muted">Times already taken are left alone.</span>
      </div>

      <div className="border border-itv-border">
        <button type="button" onClick={() => setOpen((v) => !v)} className="flex w-full items-center justify-between px-4 py-3 text-left">
          <span className="text-[13px] font-extrabold">
            Week of {start.toLocaleDateString([], { month: "short", day: "numeric" })}
          </span>
          <span className="text-[12px] text-itv-muted">{open ? "Hide" : "Show"}</span>
        </button>
        {open ? (
          <div className="overflow-x-auto border-t border-itv-border">
            <div className="flex min-w-[760px]">
              <div className="w-12 shrink-0 pt-8">
                {Array.from({ length: 24 }, (_, h) => (
                  <div key={h} style={{ height: HOUR }} className="pr-1 text-right text-[10px] leading-none text-itv-faint">
                    {h % 3 === 0 ? new Date(2000, 0, 1, h).toLocaleTimeString([], { hour: "numeric" }) : ""}
                  </div>
                ))}
              </div>
              {days.map((d) => {
                const from = +d;
                const to = +addDays(d, 1);
                const mine = items.filter((i) => +new Date(i.end_time) > from && +new Date(i.start_time) < to);
                const filled = mine.reduce((sum, i) => sum + Math.min(to, +new Date(i.end_time)) - Math.max(from, +new Date(i.start_time)), 0);
                const selected = ymd(d) === date;
                return (
                  <div key={from} className="min-w-0 flex-1 border-l border-itv-border">
                    <button
                      type="button"
                      onClick={() => onPickDay(ymd(d))}
                      className={`block h-8 w-full truncate px-1 text-[11px] font-bold ${selected ? "bg-itv-accent text-itv-on-accent" : "text-itv-muted hover:text-itv-text"}`}
                      title="Open this day"
                    >
                      {d.toLocaleDateString([], { weekday: "short", day: "numeric" })} · {Math.round(filled / 3_600_000)}h
                    </button>
                    <div className="relative bg-itv-bg" style={{ height: HOUR * 24 }}>
                      {mine.map((i) => {
                        const s = Math.max(from, +new Date(i.start_time));
                        const e = Math.min(to, +new Date(i.end_time));
                        const top = ((s - from) / 3_600_000) * HOUR;
                        const height = Math.max(3, ((e - s) / 3_600_000) * HOUR - 1);
                        return (
                          <div
                            key={i.id}
                            title={`${clock(new Date(i.start_time))} – ${clock(new Date(i.end_time))}  ${i.is_ad_break ? "Ad break" : i.title}${i.is_live ? " (live)" : ""}`}
                            style={{ top, height }}
                            className={`absolute inset-x-0.5 overflow-hidden px-1 text-[10px] leading-tight ${
                              i.is_ad_break ? "bg-itv-accent text-itv-on-accent" : i.is_live ? "bg-white text-black" : "bg-itv-surface3 text-itv-text"
                            }`}
                          >
                            {height >= 12 ? (i.is_ad_break ? "Ads" : i.title) : null}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
            <p className="border-t border-itv-border px-4 py-2 text-[11px] text-itv-muted">
              Empty space airs the holding screen. Grey is a program, white is a live show, red is an ad break. Select a day to edit it.
            </p>
          </div>
        ) : null}
      </div>
    </div>
  );
}
