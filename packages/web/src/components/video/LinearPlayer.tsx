"use client";
import { useEffect, useRef, useState } from "react";
import { apiGet } from "@/lib/api";
import { useTuneIn, type NowPlaying } from "@/hooks/useTuneIn";
import { VideoPlayer } from "./VideoPlayer";
import { YouTubePlayer } from "./YouTubePlayer";

interface Channel {
  id: string;
  name?: string;
  hls_output_url?: string | null;
  banner_url?: string | null;
  mode?: "live" | "on_demand" | "playlist";
}

/**
 * A channel, playing. One player for every kind of channel:
 *  - a live channel plays its stream, or a scheduled YouTube title;
 *  - a playlist channel plays each video straight from where it is stored,
 *    joined at the second the channel's clock has reached, with no rewind.
 */
export function LinearPlayer({ channel, offAir }: { channel: Channel; offAir?: React.ReactNode }) {
  const { currentItem, itemKey, joinSeconds, isLoading, refresh } = useTuneIn(channel.id);
  const isPlaylist = channel.mode === "playlist";

  if (isPlaylist && currentItem?.adBreak) {
    return <PlaylistBreak key={itemKey} channelId={channel.id} item={currentItem} onDone={refresh} />;
  }
  if (currentItem?.youtubeVideoId) {
    return (
      <YouTubePlayer
        key={itemKey}
        youtubeVideoId={currentItem.youtubeVideoId}
        title={currentItem.title}
        startOffset={joinSeconds}
        autoPlay
        linear
        onEnded={refresh}
      />
    );
  }
  if (isPlaylist) {
    if (currentItem?.hlsUrl) {
      return (
        <VideoPlayer
          key={itemKey}
          hlsUrl={currentItem.hlsUrl}
          startOffset={joinSeconds}
          linear
          onEnded={refresh}
          watch={{ kind: "live", channelId: channel.id, videoId: currentItem.videoId ?? null }}
        />
      );
    }
    return (
      <Card>{isLoading ? "Tuning in…" : "Nothing is playing on this channel yet."}</Card>
    );
  }
  if (channel.hls_output_url) {
    return (
      <VideoPlayer
        hlsUrl={channel.hls_output_url}
        posterUrl={channel.banner_url ?? undefined}
        watch={{ kind: "live", channelId: channel.id, videoId: currentItem?.videoId ?? null }}
      />
    );
  }
  return <>{offAir ?? <Card>Channel offline</Card>}</>;
}

function Card({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid aspect-video w-full place-items-center border border-itv-border bg-itv-surface px-6 text-center text-sm text-itv-muted">
      {children}
    </div>
  );
}

interface BreakAd {
  hlsUrl: string;
  durationSeconds: number;
  advertiserName: string | null;
  beaconUrl?: string | null;
}

// One request per viewer per break, even if the component mounts twice.
const asked = new Map<string, Promise<BreakAd[]>>();

/**
 * The break between two playlist videos: which ad to play right now (if any),
 * and how long until the next video. Shared by the website and TV players.
 */
export function usePlaylistBreak(channelId: string, item: NowPlaying, onDone: () => void) {
  const [ads, setAds] = useState<BreakAd[]>([]);
  const [at, setAt] = useState(0);
  const [left, setLeft] = useState(item.remainingSeconds);
  const endsAt = useRef(Date.now() + item.remainingSeconds * 1000);
  const key = item.key ?? channelId;

  useEffect(() => {
    let dead = false;
    if (!asked.has(key)) {
      if (asked.size > 20) asked.clear();
      asked.set(
        key,
        apiGet<{ ads: BreakAd[] }>(`/api/ads/playlist-break?channelId=${channelId}&count=play`)
          .then((r) => r.ads ?? [])
          .catch(() => [])
      );
    }
    void asked.get(key)!.then((list) => !dead && setAds(list));
    return () => {
      dead = true;
    };
  }, [key, channelId]);

  useEffect(() => {
    const t = setInterval(() => {
      const s = Math.max(0, Math.ceil((endsAt.current - Date.now()) / 1000));
      setLeft(s);
      if (s <= 0) {
        clearInterval(t);
        onDone();
      }
    }, 1000);
    return () => clearInterval(t);
  }, [onDone]);

  const next = ads[at];
  // Only start an ad that can finish before the next video begins.
  const started = useRef(-1);
  if (next && started.current !== at && left >= next.durationSeconds - 1) started.current = at;
  const ad = next && started.current === at ? next : null;
  return { ad, adKey: `${key}:${at}`, left, adEnded: () => setAt((n) => n + 1) };
}

function PlaylistBreak({ channelId, item, onDone }: { channelId: string; item: NowPlaying; onDone: () => void }) {
  const { ad, adKey, left, adEnded } = usePlaylistBreak(channelId, item, onDone);
  if (ad) {
    return (
      <div className="relative">
        <VideoPlayer key={adKey} hlsUrl={ad.hlsUrl} linear onEnded={adEnded} beaconUrl={ad.beaconUrl} />
        <div className="pointer-events-none absolute left-3 top-10 bg-itv-gold px-2 py-1 text-[11px] font-extrabold uppercase tracking-[1px] text-black">
          Ad{ad.advertiserName ? ` · ${ad.advertiserName}` : ""}
        </div>
      </div>
    );
  }
  return (
    <div className="relative grid aspect-video w-full place-items-center overflow-hidden bg-black text-center">
      {item.thumbnail ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={item.thumbnail} alt="" className="absolute inset-0 h-full w-full object-cover opacity-30" />
      ) : null}
      <div className="relative px-6">
        <p className="itv-eyebrow">Up next</p>
        <p className="mt-2 font-display text-[clamp(1.4rem,3vw,2.4rem)] font-extrabold leading-tight">{item.nextTitle}</p>
        <p className="mt-2 text-sm text-itv-muted">Starts in {left}s</p>
      </div>
    </div>
  );
}
