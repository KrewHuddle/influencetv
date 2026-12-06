"use client";
import { useEffect } from "react";
import useSWR from "swr";
import { swrFetcher } from "@/lib/api";

export interface NowPlaying {
  title: string;
  hlsUrl: string | null;
  thumbnail: string | null;
  /** Set when the current slot is a YouTube title: play it with YouTubePlayer. */
  youtubeVideoId?: string | null;
  elapsedSeconds: number;
  remainingSeconds: number;
}

/** Fetch a channel's current program for tune-in sync (seek offset). */
export function useTuneIn(channelId: string | null) {
  const { data, error, isLoading, mutate } = useSWR<{ item: NowPlaying | null }>(
    channelId ? `/api/channels/${channelId}/now-playing` : null,
    swrFetcher,
    { refreshInterval: 30_000 }
  );

  // Re-check right as the current programme ends, so the player changes over
  // on the boundary instead of up to 30 seconds late. This matters most when
  // the next (or current) slot is a YouTube title and the player must swap.
  const remaining = data?.item?.remainingSeconds;
  useEffect(() => {
    if (remaining == null || remaining > 30 * 60) return;
    const t = setTimeout(() => void mutate(), (remaining + 1) * 1000);
    return () => clearTimeout(t);
  }, [remaining, data, mutate]);

  return {
    currentItem: data?.item ?? null,
    elapsedSeconds: data?.item?.elapsedSeconds ?? 0,
    isLive: Boolean(data?.item),
    isLoading,
    error,
  };
}
