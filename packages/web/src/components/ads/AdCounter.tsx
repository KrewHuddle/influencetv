"use client";
import { useEffect, useState } from "react";
import useSWR from "swr";
import { swrFetcher } from "@/lib/api";

interface PodEntry {
  kind: "ad" | "promo";
  advertiserName: string | null;
  startsAt: string;
  durationSeconds: number;
}
interface BreakNow {
  adBreak?: boolean;
  endTime?: string;
  pod?: PodEntry[];
}

/** How far the stream a viewer watches runs behind the channel's clock. */
const STREAM_DELAY_MS = 10_000;

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** What the counter says at `now` (ms), or null outside the break. */
export function podLabel(pod: PodEntry[], endTime: string, now: number): string | null {
  const t = now - STREAM_DELAY_MS;
  const end = Date.parse(endTime);
  if (!pod.length || t < Date.parse(pod[0].startsAt) || t >= end) return null;
  const left = Math.max(0, Math.ceil((end - t) / 1000));
  const ads = pod.filter((p) => p.kind === "ad");
  const current = [...pod].reverse().find((p) => Date.parse(p.startsAt) <= t);
  if (current?.kind === "ad") return `Ad ${ads.indexOf(current) + 1} of ${ads.length} · ${clock(left)}`;
  return `Back in ${clock(left)}`;
}

/**
 * Tubi-style "Ad 1 of 3 · 0:45" over a live channel during an ad break.
 * `tv` sizes it for a television screen.
 */
export function AdCounter({ channelId, tv = false }: { channelId: string; tv?: boolean }) {
  const { data } = useSWR<{ item: BreakNow | null }>(`/api/channels/${channelId}/now-playing`, swrFetcher, {
    refreshInterval: 10_000,
  });
  const item = data?.item;
  const [now, setNow] = useState(() => Date.now());
  const active = Boolean(item?.adBreak && item.pod?.length && item.endTime);
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  if (!active || !item?.pod || !item.endTime) return null;
  const label = podLabel(item.pod, item.endTime, now);
  if (!label) return null;
  return (
    <div
      aria-live="polite"
      className={
        tv
          ? "pointer-events-none fixed right-[4vw] top-[4vw] z-40 bg-black/80 px-[1.2vw] py-[0.6vw] text-[1.3vw] font-bold text-white"
          : "pointer-events-none absolute right-3 top-3 z-20 rounded bg-black/75 px-2.5 py-1 text-xs font-bold text-white"
      }
    >
      {label}
    </div>
  );
}
