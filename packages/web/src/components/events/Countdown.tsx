"use client";
import { useEffect, useState } from "react";

/** Days, hours, minutes and seconds until a time. Shows nothing once it has passed. */
export function Countdown({ to, className }: { to: string; className?: string }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  if (now == null) return null;
  const ms = +new Date(to) - now;
  if (ms <= 0) return null;
  const s = Math.floor(ms / 1000);
  const parts: Array<[number, string]> = [
    [Math.floor(s / 86400), "days"],
    [Math.floor((s % 86400) / 3600), "hrs"],
    [Math.floor((s % 3600) / 60), "min"],
    [s % 60, "sec"],
  ];
  return (
    <div className={className} role="timer" aria-label="Time until the event starts">
      <div className="flex gap-2">
        {parts.map(([n, label]) => (
          <div key={label} className="min-w-[56px] rounded-lg bg-itv-surface2 px-2 py-1.5 text-center">
            <div className="font-display text-2xl tabular-nums leading-none">{String(n).padStart(2, "0")}</div>
            <div className="mt-1 text-[10px] uppercase tracking-wide text-itv-muted">{label}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
