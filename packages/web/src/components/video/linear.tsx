"use client";
import type { RefObject } from "react";
import { Maximize, Volume2, VolumeX } from "lucide-react";

/**
 * Shared by the no-rewind ("linear") players.
 *
 * Browsers only let a page start video with sound after the viewer has
 * interacted with it. Once they turn sound on, remember it for the rest of
 * the visit so the next video on the channel doesn't go quiet again.
 */
export const sound = { allowed: false };

/** How far a player may wander from the channel's clock before it is pulled back. */
export const DRIFT_SECONDS = 6;

export function LinearControls({
  muted,
  onToggleMute,
  box,
}: {
  muted: boolean;
  onToggleMute: () => void;
  box: RefObject<HTMLElement>;
}) {
  const fullScreen = () => {
    const el = box.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void el.requestFullscreen?.().catch(() => undefined);
  };
  const btn =
    "pointer-events-auto grid h-10 w-10 place-items-center rounded-full bg-black/60 text-white transition-colors hover:bg-black/80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-itv-cyan";
  return (
    <div className="pointer-events-none absolute inset-x-3 bottom-3 flex items-center justify-between">
      {muted ? (
        <button onClick={onToggleMute} className="pointer-events-auto flex items-center gap-1.5 rounded-full bg-black/70 px-3.5 py-2.5 text-[13px] font-semibold text-white hover:bg-black/85">
          <VolumeX size={15} /> Tap for sound
        </button>
      ) : (
        <button onClick={onToggleMute} aria-label="Mute" className={btn}>
          <Volume2 size={16} />
        </button>
      )}
      <button onClick={fullScreen} aria-label="Full screen" className={btn}>
        <Maximize size={16} />
      </button>
    </div>
  );
}
