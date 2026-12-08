"use client";
import { useEffect, useMemo, useRef, useState } from "react";

export interface TimelineItem {
  id: string;
  title: string;
  start_time: string;
  end_time: string;
  is_ad_break: boolean;
  is_live?: boolean;
}

type Kind = "program" | "live" | "ad";
const KIND_STYLE: Record<Kind, string> = {
  program: "border-l-itv-accent bg-[#2a0a27]",
  live: "border-l-itv-live bg-[#2e1114]",
  ad: "border-l-itv-gold bg-[#3a2d10]",
};
const ZOOMS = [
  { label: "Whole day", px: 40 },
  { label: "Closer", px: 110 },
  { label: "Minute by minute", px: 300 },
];
const SNAP_MIN = 5;
const kindOf = (it: TimelineItem): Kind => (it.is_ad_break ? "ad" : it.is_live ? "live" : "program");
const clock = (ms: number) =>
  new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const span = (min: number) =>
  min >= 60 ? `${Math.floor(min / 60)} hr${min % 60 ? ` ${Math.round(min % 60)} min` : ""}` : `${Math.max(1, Math.round(min))} min`;

/**
 * One day drawn top to bottom: every program, live show and ad break as a
 * block sized by its length, with open time shown as dashed gaps.
 * Click a gap to start scheduling there; drag a block (mouse) to move it.
 */
export function DayTimeline({
  items,
  dayStart,
  onPickTime,
  onMove,
  onSelect,
  selectedId,
}: {
  items: TimelineItem[];
  dayStart: Date;
  /** A gap was clicked: line the forms up at this time. */
  onPickTime: (at: Date) => void;
  /** A block was dropped at a new start time. */
  onMove: (item: TimelineItem, start: Date) => void;
  onSelect: (item: TimelineItem | null) => void;
  selectedId: string | null;
}) {
  const [zoom, setZoom] = useState(1);
  const [now, setNow] = useState(() => Date.now());
  const [drag, setDrag] = useState<{ id: string; dy: number } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const px = ZOOMS[zoom].px; // pixels per hour
  const t0 = dayStart.getTime();
  const t1 = t0 + 24 * 3600_000;
  const y = (ms: number) => ((Math.min(Math.max(ms, t0), t1) - t0) / 3600_000) * px;

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  const isToday = now >= t0 && now < t1;
  // Open the view near "now" (today) or near the first item (other days).
  const firstStart = items[0] ? new Date(items[0].start_time).getTime() : t0 + 8 * 3600_000;
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = Math.max(0, y(isToday ? Date.now() : firstStart) - 80);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t0, zoom, items.length > 0]);

  const blocks = useMemo(
    () =>
      items.map((it) => ({
        it,
        s: new Date(it.start_time).getTime(),
        e: new Date(it.end_time).getTime(),
      })),
    [items]
  );

  // Open time between items, from now (today) or the start of the day.
  const gaps = useMemo(() => {
    const out: { s: number; e: number }[] = [];
    let cursor = Math.max(t0, isToday ? now : t0);
    for (const b of blocks) {
      if (b.e <= cursor) continue;
      if (b.s - cursor >= 60_000) out.push({ s: cursor, e: b.s });
      cursor = Math.max(cursor, b.e);
    }
    if (t1 - cursor >= 60_000) out.push({ s: cursor, e: t1 });
    return out;
  }, [blocks, t0, t1, now, isToday]);

  const scheduledMin = blocks.reduce((n, b) => n + (Math.min(b.e, t1) - Math.max(b.s, t0)) / 60_000, 0);
  const adMin = blocks.filter((b) => b.it.is_ad_break).reduce((n, b) => n + (b.e - b.s) / 60_000, 0);
  const openMin = gaps.reduce((n, g) => n + (g.e - g.s) / 60_000, 0);

  const startDrag = (e: React.PointerEvent, b: (typeof blocks)[number]) => {
    onSelect(b.it);
    if (e.pointerType !== "mouse" || b.s <= Date.now()) return; // touch scrolls; aired items stay put
    const y0 = e.clientY;
    const snapPx = (SNAP_MIN / 60) * px;
    let dy = 0;
    const move = (ev: PointerEvent) => {
      dy = Math.round((ev.clientY - y0) / snapPx) * snapPx;
      setDrag({ id: b.it.id, dy });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setDrag(null);
      const shift = Math.round(((dy / px) * 60) / SNAP_MIN) * SNAP_MIN * 60_000;
      if (shift) onMove(b.it, new Date(b.s + shift));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const step = zoom === 2 ? 0.25 : 1; // hour lines; quarter hours when zoomed right in
  const lines = Array.from({ length: Math.round(24 / step) + 1 }, (_, i) => i * step);

  return (
    <div className="mb-6 border border-itv-border">
      <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2 border-b border-itv-border px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-itv-muted">
          <Key className="bg-itv-accent" label="Program" />
          <Key className="bg-itv-live" label="Live show" />
          <Key className="bg-itv-gold" label="Ad break" />
          <Key className="border border-dashed border-itv-faint" label="Open time" />
        </div>
        <div className="flex gap-1" role="group" aria-label="Zoom">
          {ZOOMS.map((z, i) => (
            <button
              key={z.label}
              type="button"
              onClick={() => setZoom(i)}
              aria-pressed={zoom === i}
              className={`px-2.5 py-1 text-[11px] font-bold ${zoom === i ? "bg-itv-accent text-itv-on-accent" : "bg-itv-surface2 text-itv-muted hover:text-itv-text"}`}
            >
              {z.label}
            </button>
          ))}
        </div>
      </div>

      <div ref={scroller} className="relative h-[460px] overflow-y-auto overscroll-contain">
        <div className="relative ml-[58px] mr-2" style={{ height: 24 * px + 1 }}>
          {lines.map((h) => (
            <div key={h} className="absolute inset-x-0 border-t border-itv-border" style={{ top: h * px, opacity: h % 1 ? 0.45 : 1 }}>
              {h < 24 ? (
                <span className="absolute -left-[58px] -top-[7px] w-[50px] text-right font-mono text-[10px] tabular-nums text-itv-faint">
                  {clock(t0 + h * 3600_000)}
                </span>
              ) : null}
            </div>
          ))}

          {gaps.map((g) => {
            const h = y(g.e) - y(g.s);
            return (
              <button
                key={g.s}
                type="button"
                onClick={() => onPickTime(new Date(Math.ceil(g.s / 60_000) * 60_000))}
                title={`Open ${clock(g.s)}–${clock(g.e)}. Click to schedule here.`}
                className="absolute inset-x-1 overflow-hidden border border-dashed border-itv-faint/60 px-2 text-left text-[11px] text-itv-faint hover:border-itv-cyan hover:text-itv-cyan"
                style={{ top: y(g.s), height: Math.max(h, 3) }}
              >
                {h >= 18 ? `Open · ${span((g.e - g.s) / 60_000)} · schedule here` : null}
              </button>
            );
          })}

          {blocks.map((b) => {
            const h = y(b.e) - y(b.s);
            const dy = drag?.id === b.it.id ? drag.dy : 0;
            const aired = b.s <= now;
            const sel = selectedId === b.it.id;
            return (
              <div
                key={b.it.id}
                onPointerDown={(e) => startDrag(e, b)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && onSelect(b.it)}
                title={`${b.it.is_ad_break ? "Ad break" : b.it.title} · ${clock(b.s)}–${clock(b.e)}`}
                className={`absolute inset-x-1 select-none overflow-hidden border-l-[3px] px-2 text-[12px] leading-tight ${b.it.is_ad_break && h < 16 ? "border-l-itv-gold bg-itv-gold" : KIND_STYLE[kindOf(b.it)]} ${aired ? "opacity-55" : "cursor-grab"} ${sel ? "z-20 ring-2 ring-itv-cyan" : "z-10"} ${dy ? "z-30 shadow-lg" : ""}`}
                style={{ top: y(b.s) + dy, height: Math.max(h - 1, 5) }}
              >
                {h >= 16 ? (
                  <span className="flex h-full items-start gap-2 pt-[2px]">
                    <span className="shrink-0 font-mono text-[10px] tabular-nums text-itv-muted">
                      {clock(b.s + (dy / px) * 3600_000)}
                    </span>
                    <span className="truncate font-semibold">{b.it.is_ad_break ? "Ad break" : b.it.title}</span>
                    {h >= 30 ? <span className="ml-auto shrink-0 text-[10px] text-itv-muted">{span((b.e - b.s) / 60_000)}</span> : null}
                  </span>
                ) : null}
              </div>
            );
          })}

          {isToday ? (
            <div className="pointer-events-none absolute inset-x-0 z-40 border-t-2 border-itv-live" style={{ top: y(now) }}>
              <span className="absolute -left-[58px] -top-[9px] bg-itv-live px-1 text-[10px] font-bold text-white">NOW</span>
            </div>
          ) : null}
        </div>
      </div>

      <p className="border-t border-itv-border px-4 py-2 text-[11px] text-itv-muted">
        {span(scheduledMin)} scheduled · {adMin ? span(adMin) : "no"} ad time · {openMin >= 1 ? `${span(openMin)} open` : "no open time"}.
        {" "}Click open time to schedule there. Click a block to move or remove it; with a mouse you can also drag it.
      </p>
    </div>
  );
}

function Key({ className, label }: { className: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={`h-2.5 w-2.5 ${className}`} />
      {label}
    </span>
  );
}

/** The panel under the timeline for the selected block: new time, or remove. */
export function SelectedBlock({
  item,
  onMove,
  onRemove,
  onClose,
}: {
  item: TimelineItem;
  onMove: (item: TimelineItem, start: Date) => void;
  onRemove: (item: TimelineItem) => void;
  onClose: () => void;
}) {
  const s = new Date(item.start_time);
  const local = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  const [at, setAt] = useState(local(s));
  const [sure, setSure] = useState(false);
  useEffect(() => { setAt(local(new Date(item.start_time))); setSure(false); }, [item.id, item.start_time]);
  const aired = s.getTime() <= Date.now();
  return (
    <div className="mb-6 flex flex-wrap items-end gap-3 border border-itv-cyan/60 bg-itv-cyan-dim px-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="text-[11px] font-bold uppercase tracking-wide text-itv-cyan">Selected</p>
        <p className="truncate text-[14px] font-semibold">{item.is_ad_break ? "Ad break" : item.title}</p>
        <p className="text-[12px] text-itv-muted">
          {clock(s.getTime())}–{clock(new Date(item.end_time).getTime())}
          {aired ? " · already started, so it can’t be changed" : ""}
        </p>
      </div>
      {!aired ? (
        <>
          <label className="block">
            <span className="mb-1 block text-[11px] text-itv-muted">New start time</span>
            <input
              type="datetime-local"
              value={at}
              onChange={(e) => setAt(e.target.value)}
              className="border border-itv-border bg-itv-surface2 px-3 py-2 text-sm outline-none"
            />
          </label>
          <button type="button" onClick={() => at && onMove(item, new Date(at))} className="bg-itv-accent px-4 py-2 text-[13px] font-bold text-itv-on-accent">
            Move
          </button>
          <button type="button" onClick={() => (sure ? onRemove(item) : setSure(true))} className="border border-itv-live px-4 py-2 text-[13px] font-bold text-itv-live">
            {sure ? "Confirm remove?" : "Remove"}
          </button>
        </>
      ) : null}
      <button type="button" onClick={onClose} className="px-2 py-2 text-[13px] text-itv-muted hover:text-itv-text">Close</button>
    </div>
  );
}
