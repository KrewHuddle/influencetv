"use client";
import { useWatchBeat, type WatchTarget } from "@/lib/watchBeat";
import { useEffect, useRef, useState } from "react";
import Hls from "hls.js";
import { Play, Pause, Volume2, VolumeX } from "lucide-react";
import { apiGet } from "@/lib/api";
import { API_URL } from "@/lib/constants";
import { Spinner } from "@/components/ui/Spinner";
import { Button } from "@/components/ui/Button";
import { DRIFT_SECONDS, LinearControls, sound } from "./linear";

interface Props {
  hlsUrl: string;
  posterUrl?: string;
  startOffset?: number;
  autoPlay?: boolean;
  onTimeUpdate?: (t: number) => void;
  /** When set, requests a VOD pre-roll ad and plays it before the content. */
  vodVideoId?: string;
  /** What a live player is showing, for watch-time numbers. */
  watch?: WatchTarget | null;
  /** Cover the parent box (absolute inset-0 + object-cover) instead of the
   * default self-sized 16:9 frame — for full-bleed hero placements. */
  fill?: boolean;
  /** With `fill`: show the whole picture (letterboxed) instead of cropping it,
   * for frames whose shape differs from the video's (the vertical feed). */
  contain?: boolean;
  /** Show the browser's playback controls (off for the tap-to-pause feed). */
  controls?: boolean;
  /** Once the viewer turns sound on, later videos start with sound too
   * (as channels do) — for the swipe feed. */
  keepSound?: boolean;
  /** Channel mode: no scrub bar, no pause, kept on the channel's clock.
   * `startOffset` is where the channel was when this player was created and
   * must not change while the same video is on. */
  linear?: boolean;
  /** The content (not an ad) played to its end. */
  onEnded?: () => void;
  /** This player is showing an ad: call this URL once when it starts playing
   * (the ad is only counted, and paid out, if it actually plays). */
  beaconUrl?: string | null;
}

interface VodAd {
  hlsUrl: string | null;
  durationSeconds: number;
  advertiserName: string | null;
  beaconUrl?: string | null;
}

/** Report that an ad started playing (once per URL). */
const fired = new Set<string>();
export function fireAdBeacon(url: string | null | undefined): void {
  if (!url || fired.has(url)) return;
  fired.add(url);
  if (fired.size > 200) fired.clear();
  const full = url.startsWith("http") ? url : `${API_URL}${url}`;
  void fetch(full, { method: "GET", keepalive: true, credentials: "omit" }).catch(() => undefined);
}

export function VideoPlayer({
  hlsUrl,
  posterUrl,
  startOffset,
  autoPlay = true,
  onTimeUpdate,
  vodVideoId,
  fill = false,
  contain = false,
  controls = true,
  keepSound = false,
  linear = false,
  onEnded,
  beaconUrl,
  watch,
}: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  // When this player was created, to work out where the channel's clock is now.
  const bornRef = useRef(Date.now());
  const [levels, setLevels] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  // Autoplay is muted (browsers block sound-on autoplay); surface an unmute affordance.
  const [muted, setMuted] = useState(false);
  // Set when even muted autoplay is rejected — show a tap-to-play overlay.
  const [blocked, setBlocked] = useState(false);
  const [adPaused, setAdPaused] = useState(false);
  const hlsRef = useRef<Hls | null>(null);

  // Ad state (Tubi-style pods). adResolved gates content load until we know
  // whether a pre-roll runs. A pod is played ad by ad; mid-roll pods cut in at
  // natural pauses and the show resumes where it stopped.
  const [adResolved, setAdResolved] = useState(!vodVideoId);
  const [adPhase, setAdPhase] = useState(false);
  const [pod, setPod] = useState<VodAd[]>([]);
  const [podIdx, setPodIdx] = useState(0);
  const [adPos, setAdPos] = useState(0);
  const [contentSeek, setContentSeek] = useState<number | undefined>(undefined);
  const midrollsRef = useRef<Array<{ atSeconds: number; ads: VodAd[] }>>([]);
  const ad = adPhase ? pod[podIdx] ?? null : null;
  useWatchBeat(watch ?? (vodVideoId ? { kind: "vod", videoId: vodVideoId } : null), videoRef, !ad);

  // Resolve the ads once on mount (only for VOD).
  useEffect(() => {
    if (!vodVideoId) return;
    let cancelled = false;
    apiGet<{ preroll: VodAd | null; prerollPod?: VodAd[]; midrolls?: Array<{ atSeconds: number; ads: VodAd[] }> }>(
      `/api/ads/vod?videoId=${vodVideoId}&count=play`
    )
      .then((r) => {
        if (cancelled) return;
        const first = (r.prerollPod?.length ? r.prerollPod : r.preroll ? [r.preroll] : []).filter((a) => a.hlsUrl);
        // Mid-rolls still ahead of where the viewer starts.
        midrollsRef.current = (r.midrolls ?? [])
          .map((m) => ({ atSeconds: m.atSeconds, ads: m.ads.filter((a) => a.hlsUrl) }))
          .filter((m) => m.ads.length && m.atSeconds > (startOffset ?? 0) + 5);
        if (first.length) {
          setPod(first);
          setPodIdx(0);
          setAdPhase(true);
        }
        setAdResolved(true);
      })
      .catch(() => !cancelled && setAdResolved(true));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vodVideoId]);

  const activeSrc = !adResolved ? null : adPhase ? ad?.hlsUrl ?? hlsUrl : hlsUrl;
  const activeSeek = adPhase ? 0 : contentSeek ?? startOffset;
  // Each ad in a pod is its own load, even if the same spot repeats.
  const adKey = adPhase ? `${podIdx}:${pod.length}` : "content";

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !activeSrc) return;
    setError(null);
    setLoading(true);
    setBlocked(false);

    const playMuted = () => {
      // Sound-on autoplay is blocked by browsers — start muted and offer unmute.
      video.muted = true;
      setMuted(true);
      void video.play().catch(() => setBlocked(true));
    };
    const applyOffset = () => {
      setLoading(false);
      const seekTo = linear && !adPhase ? (startOffset ?? 0) + (Date.now() - bornRef.current) / 1000 : activeSeek;
      if (seekTo && seekTo > 0) video.currentTime = seekTo;
      // Always autoplay the ad; content honours the prop (or plays after an ad).
      if (autoPlay || adPhase) {
        if ((linear || keepSound) && sound.allowed) {
          // The viewer already turned sound on for this channel: keep it on.
          video.muted = false;
          setMuted(false);
          void video.play().catch(() => {
            sound.allowed = false;
            playMuted();
          });
        } else {
          playMuted();
        }
      }
    };

    if (Hls.isSupported()) {
      // Standard HLS: stay three segments behind the edge so brief hiccups do not stall playback.
      const hls = new Hls({ lowLatencyMode: false, liveSyncDurationCount: 3, liveMaxLatencyDurationCount: 8, maxBufferLength: 20 });
      hlsRef.current = hls;
      hls.loadSource(activeSrc);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, (_e, data) => {
        setLevels(["Auto", ...data.levels.map((l) => `${l.height}p`)]);
        applyOffset();
      });
      let mediaRecoveries = 0;
      hls.on(Hls.Events.ERROR, (_e, data) => {
        if (data.fatal) {
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) hls.startLoad();
          else if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecoveries < 3) {
            // A bad segment or decoder hiccup: rebuild the media pipeline and carry on.
            mediaRecoveries += 1;
            console.warn("[player] recovering from media error:", data.details);
            hls.recoverMediaError();
          } else {
            console.warn("[player] fatal error:", data.type, data.details);
            setLoading(false);
            setError("Playback error");
          }
        }
      });
      return () => hls.destroy();
    }

    if (video.canPlayType("application/vnd.apple.mpegurl")) {
      video.src = activeSrc;
      video.addEventListener("loadedmetadata", applyOffset, { once: true });
    }
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSrc, activeSeek, autoPlay, adPhase, linear, adKey]);

  // Channel mode: no pausing and no falling behind. Every few seconds, put the
  // video back where the channel's clock says it should be.
  useEffect(() => {
    if (!linear) return;
    const t = setInterval(() => {
      const video = videoRef.current;
      if (!video || video.readyState < 2 || video.ended || blocked) return;
      const want = (startOffset ?? 0) + (Date.now() - bornRef.current) / 1000;
      if (Number.isFinite(video.duration) && want >= video.duration) return;
      if (Math.abs(video.currentTime - want) > DRIFT_SECONDS) video.currentTime = want;
      if (video.paused) void video.play().catch(() => undefined);
    }, 3000);
    return () => clearInterval(t);
  }, [linear, startOffset, blocked]);

  // When an ad ends: the next one in the pod, or back to the show.
  const nextAd = () => {
    setAdPaused(false);
    setAdPos(0);
    if (podIdx + 1 < pod.length) {
      setPodIdx(podIdx + 1);
    } else {
      setAdPhase(false);
      setPod([]);
      setPodIdx(0);
    }
  };
  const handleEnded = () => {
    if (adPhase) nextAd();
    else onEnded?.();
  };
  // An ad that will not play is skipped, never left in the way of the show.
  useEffect(() => {
    if (adPhase && error) {
      setError(null);
      nextAd();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adPhase, error]);

  const onTime = (t: number) => {
    if (adPhase) {
      setAdPos(t);
      return;
    }
    onTimeUpdate?.(t);
    if (linear) return;
    // Reached a mid-roll: remember where the show is and play the pod.
    const due = midrollsRef.current.filter((m) => t >= m.atSeconds);
    if (due.length) {
      midrollsRef.current = midrollsRef.current.filter((m) => t < m.atSeconds);
      const m = due[due.length - 1];
      setContentSeek(t);
      setPod(m.ads);
      setPodIdx(0);
      setAdPos(0);
      setAdPhase(true);
    }
  };
  const adsLeft = adPhase
    ? Math.max(0, Math.ceil(pod.slice(podIdx).reduce((n, a) => n + a.durationSeconds, 0) - adPos))
    : 0;

  const setLevel = (idx: number) => {
    if (hlsRef.current) hlsRef.current.currentLevel = idx - 1; // -1 = auto
  };

  const unmute = () => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = false;
    setMuted(false);
    if (linear || keepSound) sound.allowed = true;
  };

  const toggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.muted) return unmute();
    video.muted = true;
    setMuted(true);
    sound.allowed = false;
  };

  const resumeBlocked = () => {
    const video = videoRef.current;
    if (!video) return;
    // User gesture — safe to play with sound.
    video.muted = false;
    setMuted(false);
    if (linear || keepSound) sound.allowed = true;
    void video
      .play()
      .then(() => setBlocked(false))
      .catch(() => setBlocked(true));
  };

  const toggleAdPause = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      void video.play().catch(() => undefined);
      setAdPaused(false);
    } else {
      video.pause();
      setAdPaused(true);
    }
  };

  const retry = () => {
    setError(null);
    setLoading(true);
    if (hlsRef.current) hlsRef.current.startLoad();
    else if (videoRef.current) videoRef.current.load();
  };

  return (
    <div ref={boxRef} className={fill ? "absolute inset-0 bg-black" : "relative aspect-video w-full bg-black"}>
      <video
        ref={videoRef}
        poster={adPhase ? undefined : posterUrl}
        controls={controls && !adPhase && !linear}
        playsInline
        className={fill ? `h-full w-full ${contain ? "object-contain" : "object-cover"}` : "h-full w-full"}
        onEnded={handleEnded}
        onPlaying={() => fireAdBeacon(adPhase ? ad?.beaconUrl : beaconUrl)}
        onTimeUpdate={(e) => onTime(e.currentTarget.currentTime)}
        aria-label="Video player"
      />

      {adPhase && (
        <div className="absolute left-3 top-3 flex items-center gap-2 bg-itv-accent px-2 py-1 text-[11px] font-extrabold uppercase tracking-[1px] text-itv-on-accent">
          Ad {podIdx + 1} of {pod.length} · {Math.floor(adsLeft / 60)}:{String(adsLeft % 60).padStart(2, "0")}
          {ad?.advertiserName ? ` · ${ad.advertiserName}` : ""}
        </div>
      )}

      {/* Ad phase hides native controls — keep pause reachable (WCAG 2.2.2). */}
      {adPhase && !blocked && (
        <button
          onClick={toggleAdPause}
          aria-label={adPaused ? "Play ad" : "Pause ad"}
          className="absolute bottom-3 left-3 grid h-10 w-10 place-items-center rounded-full bg-black/60 text-white transition-colors hover:bg-black/80"
        >
          {adPaused ? <Play size={16} /> : <Pause size={16} />}
        </button>
      )}

      {/* Unmute affordance while auto-muted. */}
      {linear && !blocked && !error && !loading && (
        <LinearControls muted={muted} onToggleMute={toggleMute} box={boxRef} />
      )}
      {muted && !linear && !blocked && !error && (
        <button
          onClick={unmute}
          aria-label="Unmute"
          className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-black/60 px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-black/80"
        >
          <VolumeX size={14} /> Tap to unmute
        </button>
      )}
      {!muted && adPhase && !blocked && (
        <span className="absolute bottom-3 right-3 grid h-10 w-10 place-items-center rounded-full bg-black/60 text-white">
          <Volume2 size={16} />
        </span>
      )}

      {loading && !error && (
        <div className="absolute inset-0 grid place-items-center">
          <Spinner className="h-8 w-8" />
        </div>
      )}

      {/* Autoplay fully blocked — explicit tap-to-play. */}
      {blocked && !error && (
        <button
          onClick={resumeBlocked}
          aria-label="Play"
          className="absolute inset-0 grid place-items-center bg-black/50"
        >
          <span className="grid h-16 w-16 place-items-center rounded-full bg-itv-accent text-itv-on-accent shadow-glow-accent">
            <Play size={26} fill="currentColor" />
          </span>
        </button>
      )}

      {!adPhase && !linear && levels.length > 1 && (
        <select
          aria-label="Quality"
          onChange={(e) => setLevel(Number(e.target.value))}
          className="absolute bottom-3 right-3 rounded-sm bg-black/70 px-2 py-1 text-xs text-white outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-itv-accent"
        >
          {levels.map((l, i) => (
            <option key={l} value={i}>
              {l}
            </option>
          ))}
        </select>
      )}

      {error && (
        <div className="absolute inset-0 grid place-items-center bg-black/80">
          <div className="flex flex-col items-center gap-3">
            <p className="text-sm text-itv-live">{error}</p>
            <Button variant="subtle" size="sm" onClick={retry}>
              Retry
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
