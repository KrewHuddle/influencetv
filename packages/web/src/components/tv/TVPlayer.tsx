"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Hls from "hls.js";
import { formatDuration } from "@/lib/constants";
import { loadYouTubeApi, youtubeErrorText, type YTPlayer } from "@/lib/youtubeApi";

interface Props {
  /** Exactly one source: a YouTube id, or an HLS/MP4 address. */
  youtubeVideoId?: string | null;
  hlsUrl?: string | null;
  /** "vod": seekable, progress bar. "live": a scheduled slot, no seeking. */
  mode: "vod" | "live";
  title: string;
  subtitle?: string;
  startAt?: number;
  /** Playlist channels: `startAt` is where the channel's clock was when this
   *  player was created. Join there, stay on the clock, and don't pause. */
  clock?: boolean;
  hint?: string;
  onEnded?: () => void;
  /** Called once each time playback actually starts (ads use it to be counted). */
  onPlaying?: () => void;
  /** Where playback is, about once a second (for resume and Continue Watching). */
  onProgress?: (position: number, duration: number) => void;
  /** The video can't play (removed, blocked from embedding, network). */
  onError?: (message: string) => void;
  /** First refusal on a key (e.g. Up/Down to change channel). Return true if handled. */
  onKey?: (key: string) => boolean;
}

const SEEK = 10;
const OVERLAY_MS = 4000;

/**
 * Full-screen playback for the TV pages, driven entirely by the remote:
 * Enter or Play/Pause toggles, Left/Right skip ten seconds on demand.
 * YouTube titles play in YouTube's own player with its controls hidden.
 */
export function TVPlayer({ youtubeVideoId, hlsUrl, mode, title, subtitle, startAt = 0, clock = false, hint, onEnded, onPlaying, onProgress, onError, onKey }: Props) {
  const mount = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const yt = useRef<YTPlayer | null>(null);
  const [paused, setPaused] = useState(false);
  const [waiting, setWaiting] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [overlay, setOverlay] = useState(true);
  const [pos, setPos] = useState(startAt);
  const [dur, setDur] = useState(0);
  const hide = useRef<ReturnType<typeof setTimeout>>();
  const ended = useRef(onEnded);
  ended.current = onEnded;
  const progress = useRef(onProgress);
  progress.current = onProgress;
  const failed = useRef(onError);
  failed.current = onError;

  useEffect(() => {
    if (error) failed.current?.(error);
  }, [error]);

  // Report position once a second at most.
  const reported = useRef(-1);
  useEffect(() => {
    const whole = Math.floor(pos);
    if (whole === reported.current) return;
    reported.current = whole;
    progress.current?.(pos, dur);
  }, [pos, dur]);

  const wake = useCallback(() => {
    setOverlay(true);
    clearTimeout(hide.current);
    hide.current = setTimeout(() => setOverlay(false), OVERLAY_MS);
  }, []);

  // ── YouTube ──
  useEffect(() => {
    if (!youtubeVideoId) return;
    let dead = false;
    let tick: ReturnType<typeof setInterval>;
    setError(null);
    setWaiting(true);
    loadYouTubeApi()
      .then(() => {
        if (dead || !mount.current || !window.YT) return;
        const el = document.createElement("div");
        mount.current.replaceChildren(el);
        yt.current = new window.YT.Player(el, {
          width: "100%",
          height: "100%",
          videoId: youtubeVideoId,
          playerVars: { autoplay: 1, controls: 0, disablekb: 1, fs: 0, rel: 0, modestbranding: 1, playsinline: 1, iv_load_policy: 3, start: Math.max(0, Math.floor(startAt)) },
          events: {
            onReady: () => {
              yt.current?.playVideo();
              tick = setInterval(() => {
                setPos(yt.current?.getCurrentTime() ?? 0);
                setDur(yt.current?.getDuration() ?? 0);
              }, 1000);
            },
            // -1 unstarted, 0 ended, 1 playing, 2 paused, 3 buffering
            onStateChange: (e: { data: number }) => {
              setWaiting(e.data === 3 || e.data === -1);
              setPaused(e.data === 2);
              if (e.data === 0) ended.current?.();
            },
            onError: (e: { data: number }) => setError(youtubeErrorText(e.data)),
          },
        });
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
  }, [youtubeVideoId, startAt]);

  // ── our own streams ──
  useEffect(() => {
    const el = video.current;
    if (youtubeVideoId || !hlsUrl || !el) return;
    setError(null);
    let hls: Hls | null = null;
    if (/\.m3u8(\?|$)/i.test(hlsUrl) && Hls.isSupported()) {
      // Channels are standard HLS (2-second segments). Low-latency mode expects a
      // different kind of stream and plays too close to the edge, which stalls.
      hls = new Hls({ lowLatencyMode: false, liveSyncDurationCount: 3, liveMaxLatencyDurationCount: 8, maxBufferLength: 20 });
      hls.loadSource(hlsUrl);
      hls.attachMedia(el);
      hls.on(Hls.Events.ERROR, (_e, d) => d.fatal && setError("This stream can’t be played right now."));
    } else {
      el.src = hlsUrl;
    }
    const born = Date.now();
    const clockNow = () => startAt + (Date.now() - born) / 1000;
    const start = () => {
      if (clock) el.currentTime = clockNow();
      else if (mode === "vod" && startAt > 5) el.currentTime = startAt;
      void el.play().catch(() => setPaused(true));
    };
    el.addEventListener("loadedmetadata", start, { once: true });
    const sync = clock
      ? setInterval(() => {
          if (el.readyState < 2 || el.ended) return;
          const want = clockNow();
          if (Number.isFinite(el.duration) && want >= el.duration) return;
          if (Math.abs(el.currentTime - want) > 6) el.currentTime = want;
          if (el.paused) void el.play().catch(() => undefined);
        }, 3000)
      : undefined;
    return () => {
      clearInterval(sync);
      el.removeEventListener("loadedmetadata", start);
      hls?.destroy();
      el.removeAttribute("src");
      el.load();
    };
  }, [hlsUrl, youtubeVideoId, mode, startAt, clock]);

  useEffect(() => {
    wake();
    return () => clearTimeout(hide.current);
  }, [wake, youtubeVideoId, hlsUrl]);

  // ── remote ──
  useEffect(() => {
    const toggle = () => {
      if (yt.current) yt.current.getPlayerState() === 1 ? yt.current.pauseVideo() : yt.current.playVideo();
      else if (video.current) video.current.paused ? void video.current.play() : video.current.pause();
    };
    const seekBy = (d: number) => {
      if (yt.current) yt.current.seekTo(Math.max(0, yt.current.getCurrentTime() + d), true);
      else if (video.current) video.current.currentTime = Math.max(0, video.current.currentTime + d);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (onKey?.(e.key)) return e.preventDefault();
      if (["Escape", "Backspace", "GoBack", "BrowserBack"].includes(e.key) || e.keyCode === 27) return; // page handles Back
      wake();
      if (error) return;
      if (clock) return; // a playlist channel has no pause
      if (e.key === "Enter" || e.key === " " || e.key === "MediaPlayPause") toggle();
      else if (e.key === "MediaPlay") yt.current?.playVideo() ?? void video.current?.play();
      else if (e.key === "MediaPause") yt.current?.pauseVideo() ?? video.current?.pause();
      else if (mode === "vod" && (e.key === "ArrowLeft" || e.key === "MediaRewind")) seekBy(-SEEK);
      else if (mode === "vod" && (e.key === "ArrowRight" || e.key === "MediaFastForward")) seekBy(SEEK);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [error, mode, onKey, wake, clock]);

  const live = mode === "live";
  const show = overlay || paused;

  return (
    <div className="fixed inset-0 bg-black">
      {youtubeVideoId ? (
        // pointer-events off: the page, not YouTube's frame, owns the remote
        <div ref={mount} className="pointer-events-none absolute inset-0 [&>iframe]:h-full [&>iframe]:w-full" />
      ) : (
        <video
          ref={video}
          className="absolute inset-0 h-full w-full"
          playsInline
          onTimeUpdate={(e) => setPos(e.currentTarget.currentTime)}
          onDurationChange={(e) => setDur(Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0)}
          onPlaying={() => {
            setWaiting(false);
            setPaused(false);
            onPlaying?.();
          }}
          onPause={() => setPaused(true)}
          onWaiting={() => setWaiting(true)}
          onEnded={() => ended.current?.()}
        />
      )}

      {waiting && !error && !paused ? (
        <div className="absolute inset-0 grid place-items-center">
          <span className="h-[4vw] w-[4vw] animate-spin rounded-full border-[0.35vw] border-white/25 border-t-white" />
        </div>
      ) : null}

      {error ? (
        <div className="absolute inset-0 grid place-items-center bg-itv-bg text-center">
          <div>
            <p className="font-display text-[3vw] font-bold">{error}</p>
            <p className="mt-[1vw] text-[1.4vw] text-itv-muted">Press Back to return.</p>
          </div>
        </div>
      ) : null}

      <div className={`pointer-events-none absolute inset-0 flex flex-col justify-between transition-opacity duration-300 ${show && !error ? "opacity-100" : "opacity-0"}`}>
        <div className="flex items-center gap-[1.2vw] bg-gradient-to-b from-black/85 to-transparent px-[5vw] pb-[5vw] pt-[3vw]">
          {live ? <span className="bg-itv-live px-[0.8vw] py-[0.3vw] text-[1vw] font-bold tracking-[0.14em]">LIVE</span> : null}
          <div className="min-w-0">
            <p className="truncate font-display text-[2.6vw] font-bold leading-none">{title}</p>
            {subtitle ? <p className="mt-[0.5vw] truncate text-[1.3vw] text-itv-muted">{subtitle}</p> : null}
          </div>
        </div>
        <div className="bg-gradient-to-t from-black/85 to-transparent px-[5vw] pb-[3vw] pt-[5vw]">
          {!live ? (
            <div className="flex items-center gap-[1.2vw] font-mono text-[1.2vw] tabular-nums">
              <span>{formatDuration(pos) || "0:00"}</span>
              <div className="h-[0.4vw] flex-1 bg-white/25">
                <div className="h-full bg-itv-accent" style={{ width: `${dur > 0 ? Math.min(100, (pos / dur) * 100) : 0}%` }} />
              </div>
              <span>{formatDuration(dur)}</span>
            </div>
          ) : null}
          <p className="mt-[1vw] text-[1.2vw] text-itv-muted">
            {paused ? "Paused · " : ""}
            {hint}
          </p>
        </div>
      </div>
    </div>
  );
}
