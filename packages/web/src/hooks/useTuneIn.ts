"use client";
import { useCallback, useEffect, useRef } from "react";
import useSWR from "swr";
import { swrFetcher } from "@/lib/api";

export interface NowPlaying {
  /** The video on now (none during an ad break). */
  videoId?: string | null;
  title: string;
  hlsUrl: string | null;
  thumbnail: string | null;
  /** Set when the current slot is a YouTube title: play it with YouTubePlayer. */
  youtubeVideoId?: string | null;
  elapsedSeconds: number;
  remainingSeconds: number;
  /** Playlist channels: the viewer's player loads each video itself. */
  playlist?: boolean;
  /** Changes whenever the player has to load something new. */
  key?: string;
  /** Playlist channels: an ad break between two videos. */
  adBreak?: boolean;
  nextTitle?: string;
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

  const item = data?.item ?? null;

  // Where to join the current programme. Fixed once per programme: each poll
  // reports a later offset, and following it would restart the player.
  const itemKey = item ? (item.key ?? `${item.youtubeVideoId ?? item.hlsUrl ?? "stream"}`) : null;
  const join = useRef<{ key: string; at: number } | null>(null);
  if (itemKey && item && join.current?.key !== itemKey) join.current = { key: itemKey, at: item.elapsedSeconds };

  const refresh = useCallback(() => void mutate(), [mutate]);

  return {
    currentItem: item,
    elapsedSeconds: item?.elapsedSeconds ?? 0,
    /** Stable for as long as the same programme is on. */
    itemKey,
    joinSeconds: itemKey && join.current?.key === itemKey ? join.current.at : 0,
    isLive: Boolean(item),
    isLoading,
    error,
    refresh,
  };
}
