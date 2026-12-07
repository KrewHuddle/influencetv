"use client";
import type { RepeatMode } from "./repeat";

const select =
  "h-10 w-full border border-itv-border bg-itv-surface2 px-3 text-sm text-itv-text outline-none focus:border-itv-muted";
const label = "mb-1.5 block text-xs font-medium uppercase tracking-wide text-itv-muted";

/** "Repeats" + "Until" for a schedule form. */
export function RepeatFields(props: { mode: RepeatMode; until: string; onMode: (m: RepeatMode) => void; onUntil: (d: string) => void }) {
  const { mode, until, onMode, onUntil } = props;
  return (
    <div className="grid grid-cols-2 gap-3">
      <label className="block">
        <span className={label}>Repeats</span>
        <select value={mode} onChange={(e) => onMode(e.target.value as RepeatMode)} className={select}>
          <option value="none">Doesn&rsquo;t repeat</option>
          <option value="daily">Every day</option>
          <option value="weekdays">Every weekday</option>
          <option value="weekly">Every week</option>
        </select>
      </label>
      {mode !== "none" ? (
        <label className="block">
          <span className={label}>Until</span>
          <input type="date" value={until} onChange={(e) => onUntil(e.target.value)} required className={select} />
        </label>
      ) : null}
    </div>
  );
}
