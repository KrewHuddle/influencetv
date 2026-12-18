import React, { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  View,
  useTVEventHandler,
  type HWEvent,
} from "react-native";
import LinearGradient from "react-native-linear-gradient";
import Video, { type VideoRef } from "react-native-video";
import { COLORS, SAFE } from "../lib/constants";
import { formatDuration } from "../lib/types";

interface Props {
  hlsUrl: string;
  /**
   * `live`: always at the live edge, no pause/seek. `vod`: full transport
   * controls. `ad`: plays to the end with no pause/seek and no overlay.
   */
  mode: "live" | "vod" | "ad";
  title?: string;
  subtitle?: string;
  /** Rendered top-left in the overlay (channel number, etc.). */
  header?: ReactNode;
  /** One-line remote hint shown in the overlay. */
  hint?: string;
  /** VOD only: position in seconds to resume from. */
  startAt?: number;
  /** VOD only: called about once a second while playing. */
  onProgress?: (positionSeconds: number, durationSeconds: number) => void;
  /** VOD only: playback reached the end. */
  onEnded?: () => void;
  /**
   * Gets every remote key before the player does. Return true to consume it
   * (used by the channel screen for up/down channel surfing).
   */
  onRemoteKey?: (key: string) => boolean;
  /** About once a second while the video is actually playing (all modes). */
  onPlaybackTick?: (positionSeconds: number, durationSeconds: number) => void;
  /** The first moment the video plays (used to count ad views). */
  onStarted?: () => void;
  /** Ad mode: the video can't play, so move on instead of retrying. */
  onFatal?: () => void;
}

const SEEK_STEP = 10;
const OVERLAY_MS = 5000;
const MAX_RETRIES = 5;
// Keys that should repeat while held.
const REPEATABLE = new Set(["left", "right", "rewind", "fastForward"]);

/** Full-screen HLS player for Fire TV (ExoPlayer via react-native-video). */
export function TVPlayer({
  hlsUrl,
  mode,
  title,
  subtitle,
  header,
  hint,
  startAt,
  onProgress,
  onEnded,
  onRemoteKey,
  onPlaybackTick,
  onStarted,
  onFatal,
}: Props) {
  const started = useRef(false);
  const ref = useRef<VideoRef>(null);
  const [paused, setPaused] = useState(false);
  const [buffering, setBuffering] = useState(true);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [overlay, setOverlay] = useState(true);
  // Bumping `attempt` remounts <Video>, which is the only reliable way to
  // recover a dead HLS session.
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);

  const positionRef = useRef(0);
  const durationRef = useRef(0);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastKeyDown = useRef<Record<string, number>>({});

  const showOverlay = useCallback(() => {
    setOverlay(true);
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setOverlay(false), OVERLAY_MS);
  }, []);

  // New stream (channel change) → start clean.
  useEffect(() => {
    setFailed(false);
    setBuffering(true);
    setPaused(false);
    setPosition(0);
    setDuration(0);
    positionRef.current = 0;
    durationRef.current = 0;
    setAttempt(0);
    started.current = false;
    showOverlay();
  }, [hlsUrl, showOverlay]);

  useEffect(
    () => () => {
      if (hideTimer.current) clearTimeout(hideTimer.current);
      if (retryTimer.current) clearTimeout(retryTimer.current);
    },
    []
  );

  const seekBy = useCallback((delta: number) => {
    const max = durationRef.current > 0 ? durationRef.current - 1 : Number.MAX_SAFE_INTEGER;
    const next = Math.max(0, Math.min(max, positionRef.current + delta));
    positionRef.current = next;
    setPosition(next);
    ref.current?.seek(next);
  }, []);

  const retry = useCallback(() => {
    setFailed(false);
    setBuffering(true);
    setAttempt((a) => a + 1);
  }, []);

  const handleKey = useCallback(
    (key: string) => {
      if (failed) {
        if (key === "select" || key === "playPause" || key === "play") {
          setAttempt(0);
          retry();
        }
        return;
      }
      if (onRemoteKey?.(key)) {
        showOverlay();
        return;
      }
      if (mode === "ad") return;
      if (mode === "vod") {
        if (key === "select" || key === "playPause") setPaused((p) => !p);
        else if (key === "play") setPaused(false);
        else if (key === "pause") setPaused(true);
        else if (key === "left" || key === "rewind") seekBy(-SEEK_STEP);
        else if (key === "right" || key === "fastForward") seekBy(SEEK_STEP);
      }
      showOverlay();
    },
    [failed, mode, onRemoteKey, retry, seekBy, showOverlay]
  );

  useTVEventHandler((evt: HWEvent) => {
    const key = evt.eventType;
    if (key === "focus" || key === "blur" || key === "pan" || key.startsWith("long")) return;
    // Android reports key-down (0) and key-up (1). Collapse them into one
    // logical press: seek keys act on key-down (so holding repeats), everything
    // else on key-up. If a platform only reports key-up, seek keys still work.
    const now = Date.now();
    if (evt.eventKeyAction === 0) {
      lastKeyDown.current[key] = now;
      if (!REPEATABLE.has(key)) return;
    } else if (REPEATABLE.has(key) && now - (lastKeyDown.current[key] ?? 0) < 1500) {
      return;
    }
    handleKey(key);
  });

  const live = mode === "live";
  const isAd = mode === "ad";
  const progress = duration > 0 ? Math.min(1, position / duration) : 0;
  const overlayVisible = overlay || paused;

  return (
    <View style={styles.container}>
      {!failed && (
        <Video
          key={`${hlsUrl}#${attempt}`}
          ref={ref}
          source={{ uri: hlsUrl, type: /\.mp4(\?|$)/i.test(hlsUrl) ? undefined : "m3u8" }}
          style={StyleSheet.absoluteFill}
          resizeMode="contain"
          controls={false}
          paused={paused}
          progressUpdateInterval={1000}
          onLoad={(e) => {
            setBuffering(false);
            if (!live) {
              durationRef.current = e.duration;
              setDuration(e.duration);
              // Resume, but not if we would land in the closing seconds.
              const resume = attempt > 0 ? positionRef.current : startAt ?? 0;
              if (resume > 5 && resume < e.duration - 15) {
                positionRef.current = resume;
                setPosition(resume);
                ref.current?.seek(resume);
              }
            }
          }}
          onBuffer={(e) => setBuffering(e.isBuffering)}
          onProgress={(e) => {
            if (!paused) {
              if (!started.current) {
                started.current = true;
                onStarted?.();
              }
              onPlaybackTick?.(e.currentTime, durationRef.current);
            }
            if (live) return;
            positionRef.current = e.currentTime;
            setPosition(e.currentTime);
            onProgress?.(e.currentTime, durationRef.current);
          }}
          onEnd={() => {
            if (!live) onEnded?.();
          }}
          onError={() => {
            if (isAd && onFatal) {
              onFatal();
              return;
            }
            if (attempt < MAX_RETRIES) {
              // 2s, 4s, 6s… then give up and let the viewer retry by hand.
              retryTimer.current = setTimeout(retry, 2000 * (attempt + 1));
              setBuffering(true);
            } else {
              setFailed(true);
            }
          }}
        />
      )}

      {buffering && !failed && (
        <View style={styles.center} pointerEvents="none">
          <ActivityIndicator color={COLORS.accent} size="large" />
        </View>
      )}

      {failed && (
        <View style={styles.center}>
          <Text style={styles.failTitle}>
            {live ? "This channel is having trouble" : "We couldn\u2019t play this video"}
          </Text>
          <Text style={styles.failHint}>Press Select to try again, or Back to leave.</Text>
        </View>
      )}

      {overlayVisible && !failed && !isAd && (
        <>
          {header ? <View style={styles.header}>{header}</View> : null}
          <LinearGradient
            colors={["transparent", "rgba(10,11,13,0.95)"]}
            style={styles.bottom}
            pointerEvents="none"
          >
            <View style={styles.titleRow}>
              {live && (
                <View style={styles.liveBadge}>
                  <Text style={styles.liveText}>LIVE</Text>
                </View>
              )}
              {paused && <Text style={styles.paused}>PAUSED</Text>}
              {title ? (
                <Text style={styles.title} numberOfLines={1}>
                  {title}
                </Text>
              ) : null}
            </View>
            {subtitle ? (
              <Text style={styles.subtitle} numberOfLines={1}>
                {subtitle}
              </Text>
            ) : null}
            {!live && duration > 0 && (
              <View style={styles.transport}>
                <Text style={styles.time}>{formatDuration(position) || "0:00"}</Text>
                <View style={styles.track}>
                  <View style={[styles.fill, { width: `${progress * 100}%` }]} />
                </View>
                <Text style={styles.time}>{formatDuration(duration)}</Text>
              </View>
            )}
            {hint ? <Text style={styles.hint}>{hint}</Text> : null}
          </LinearGradient>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#000" },
  center: {
    ...StyleSheet.absoluteFillObject,
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
  },
  failTitle: { color: COLORS.white, fontSize: 32, fontWeight: "700" },
  failHint: { color: COLORS.textSecondary, fontSize: 22 },
  header: { position: "absolute", top: SAFE.y, left: SAFE.x },
  bottom: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: SAFE.x,
    paddingBottom: SAFE.y,
    paddingTop: 120,
  },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 14 },
  liveBadge: {
    backgroundColor: COLORS.live,
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 2,
  },
  liveText: { color: COLORS.white, fontSize: 16, fontWeight: "800", letterSpacing: 1 },
  paused: { color: COLORS.accent, fontSize: 16, fontWeight: "800", letterSpacing: 2 },
  title: { color: COLORS.white, fontSize: 32, fontWeight: "700", flexShrink: 1 },
  subtitle: { color: COLORS.textSecondary, fontSize: 22, marginTop: 4 },
  transport: { flexDirection: "row", alignItems: "center", gap: 16, marginTop: 18 },
  time: { color: COLORS.white, fontSize: 18, fontVariant: ["tabular-nums"], minWidth: 64 },
  track: { flex: 1, height: 6, backgroundColor: "rgba(255,255,255,0.2)", borderRadius: 3 },
  fill: { height: 6, backgroundColor: COLORS.accent, borderRadius: 3 },
  hint: { color: COLORS.textMuted, fontSize: 18, marginTop: 14 },
});
