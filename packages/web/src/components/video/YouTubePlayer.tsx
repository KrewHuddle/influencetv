"use client";
import { useEffect, useRef, useState } from "react";
import { loadYouTubeApi, youtubeErrorText, type YTPlayer } from "@/lib/youtubeApi";
import { DRIFT_SECONDS, LinearControls, sound } from "./linear";

interface Props {
  youtubeVideoId: string;
  title?: string;
  /** Seconds into the video to start at (live channels join mid-programme). */
  startOffset?: number;
  autoPlay?: boolean;
  /** Live-channel mode: no scrubbing, no pause, and the player is kept on the
   *  channel's clock so every viewer sees the same moment. `startOffset` must
   *  stay the same for as long as the same programme is on. */
  linear?: boolean;
  onEnded?: () => void;
}

/**
 * A YouTube title, played by YouTube's own embedded player.
 *
 * The video is never fetched or re-hosted by us — the player loads it straight
 * from YouTube, and YouTube may show its own ads.
 */
export function YouTubePlayer(props: Props) {
  return props.linear ? <LinearYouTube {...props} /> : <PlainYouTube {...props} />;
}

function PlainYouTube({ youtubeVideoId, title, startOffset = 0, autoPlay = false }: Props) {
  const params = new URLSearchParams({
    rel: "0",
    modestbranding: "1",
    playsinline: "1",
    ...(autoPlay ? { autoplay: "1" } : {}),
    ...(startOffset > 0 ? { start: String(Math.floor(startOffset)) } : {}),
  });
  return (
    <div className="relative aspect-video w-full overflow-hidden bg-black">
      <iframe
        key={`${youtubeVideoId}:${Math.floor(startOffset)}`}
        src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(youtubeVideoId)}?${params.toString()}`}
        title={title ?? "YouTube video"}
        className="absolute inset-0 h-full w-full"
        allow="accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture; fullscreen"
        allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin"
      />
    </div>
  );
}

function LinearYouTube({ youtubeVideoId, startOffset = 0, onEnded }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const mount = useRef<HTMLDivElement>(null);
  const yt = useRef<YTPlayer | null>(null);
  const [muted, setMuted] = useState(!sound.allowed);
  const [error, setError] = useState<string | null>(null);
  const ended = useRef(onEnded);
  ended.current = onEnded;

  useEffect(() => {
    let dead = false;
    let tick: ReturnType<typeof setInterval> | undefined;
    const born = Date.now();
    let ready = 0;
    setError(null);
    setMuted(!sound.allowed);
    loadYouTubeApi()
      .then(() => {
        if (dead || !mount.current || !window.YT) return;
        const el = document.createElement("div");
        mount.current.replaceChildren(el);
        const player = new window.YT.Player(el, {
          width: "100%",
          height: "100%",
          videoId: youtubeVideoId,
          playerVars: {
            autoplay: 1, controls: 0, disablekb: 1, fs: 0, rel: 0, modestbranding: 1, playsinline: 1,
            iv_load_policy: 3, mute: sound.allowed ? 0 : 1, start: Math.max(0, Math.floor(startOffset)),
          },
          events: {
            onReady: () => {
              ready = Date.now();
              if (!sound.allowed) player.mute();
              player.playVideo();
              tick = setInterval(() => {
                const state = player.getPlayerState(); // -1 unstarted, 1 playing, 2 paused, 3 buffering, 5 cued
                // The browser refused to start with sound: start muted instead.
                if ((state === -1 || state === 5) && Date.now() - ready > 2500 && !player.isMuted()) {
                  sound.allowed = false;
                  player.mute();
                  setMuted(true);
                  player.playVideo();
                }
                // A channel has no pause: carry on, and stay on the clock.
                if (state === 2) player.playVideo();
                const want = startOffset + (Date.now() - born) / 1000;
                if (state === 1 && Math.abs(player.getCurrentTime() - want) > DRIFT_SECONDS) player.seekTo(want, true);
              }, 3000);
            },
            onStateChange: (e: { data: number }) => {
              if (e.data === 0) ended.current?.();
            },
            onError: (e: { data: number }) => setError(youtubeErrorText(e.data)),
          },
        });
        yt.current = player;
      })
      .catch(() => !dead && setError("Couldn’t reach YouTube. Check the connection."));
    return () => {
      dead = true;
      clearInterval(tick);
      try {
        yt.current?.destroy();
      } catch {
        /* already gone */
      }
      yt.current = null;
    };
  }, [youtubeVideoId, startOffset]);

  const toggleMute = () => {
    const p = yt.current;
    if (!p) return;
    if (muted) {
      p.unMute();
      p.playVideo();
      sound.allowed = true;
      setMuted(false);
    } else {
      p.mute();
      sound.allowed = false;
      setMuted(true);
    }
  };

  return (
    <div ref={box} className="relative aspect-video w-full overflow-hidden bg-black">
      {/* pointer-events off: no pausing or scrubbing through YouTube's frame */}
      <div ref={mount} className="pointer-events-none absolute inset-0 [&>iframe]:h-full [&>iframe]:w-full" />
      {error ? (
        <div className="absolute inset-0 grid place-items-center bg-black/85 px-6 text-center text-sm text-itv-muted">{error}</div>
      ) : (
        <LinearControls muted={muted} onToggleMute={toggleMute} box={box} />
      )}
    </div>
  );
}
