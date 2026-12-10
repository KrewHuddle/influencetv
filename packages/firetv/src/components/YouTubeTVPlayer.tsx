import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  View,
  useTVEventHandler,
  type HWEvent,
} from "react-native";
import { WebView, type WebViewMessageEvent } from "react-native-webview";
import { API_URL, COLORS, SAFE } from "../lib/constants";
import { formatDuration } from "../lib/types";

interface Props {
  youtubeVideoId: string;
  /** "vod": seekable with a progress bar. "live": a scheduled slot on a channel, no seeking. */
  mode: "vod" | "live";
  title: string;
  subtitle?: string;
  /** Seconds in: the resume point (vod) or how far into the slot the channel is (live). */
  startAt?: number;
  hint?: string;
  onProgress?: (position: number, duration: number) => void;
  onEnded?: () => void;
  /** Gets first refusal on remote keys (e.g. up/down to change channel). */
  onRemoteKey?: (key: string) => boolean;
}

const SEEK_SECONDS = 10;
const OVERLAY_MS = 4000;
const REPEATABLE = new Set(["left", "right", "rewind", "fastForward"]);

/**
 * The page the WebView shows: YouTube's own IFrame player, full bleed, with
 * its on-screen controls off. The remote drives it through the player API and
 * the page reports state back. Nothing here fetches or re-hosts the video.
 */
function playerHtml(videoId: string, startAt: number): string {
  const vars = JSON.stringify({
    autoplay: 1,
    controls: 0,
    disablekb: 1,
    fs: 0,
    rel: 0,
    modestbranding: 1,
    playsinline: 1,
    iv_load_policy: 3,
    start: Math.max(0, Math.floor(startAt)),
  });
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<style>html,body,#p{margin:0;width:100%;height:100%;background:#000;overflow:hidden}</style></head><body>
<div id="p"></div>
<script>
  var player, timer;
  function send(m){ window.ReactNativeWebView.postMessage(JSON.stringify(m)); }
  function tick(){ try { send({t:"time", pos: player.getCurrentTime()||0, dur: player.getDuration()||0}); } catch(e){} }
  function onYouTubeIframeAPIReady(){
    player = new YT.Player("p", { width:"100%", height:"100%", videoId:${JSON.stringify(videoId)}, playerVars:${vars},
      events: {
        onReady: function(){ send({t:"ready"}); player.playVideo(); timer = setInterval(tick, 1000); },
        onStateChange: function(e){ send({t:"state", s:e.data}); },
        onError: function(e){ send({t:"error", code:e.data}); }
      }});
  }
  window.cmd = function(name, arg){
    if (!player) return;
    if (name === "toggle") { player.getPlayerState() === 1 ? player.pauseVideo() : player.playVideo(); }
    else if (name === "play") player.playVideo();
    else if (name === "pause") player.pauseVideo();
    else if (name === "seekBy") { player.seekTo(Math.max(0, (player.getCurrentTime()||0) + arg), true); tick(); }
  };
  var s = document.createElement("script"); s.src = "https://www.youtube.com/iframe_api";
  s.onerror = function(){ send({t:"error", code:-1}); };
  document.head.appendChild(s);
</script></body></html>`;
}

/** YouTube player error codes, in plain words. */
function describeError(code: number): string {
  if (code === 100) return "This video was removed or made private.";
  if (code === 101 || code === 150 || code === 153) return "The owner doesn’t allow this video to play here.";
  if (code === -1) return "Couldn’t reach YouTube. Check the connection.";
  return "This video can’t be played right now.";
}

export function YouTubeTVPlayer({
  youtubeVideoId,
  mode,
  title,
  subtitle,
  startAt = 0,
  hint,
  onProgress,
  onEnded,
  onRemoteKey,
}: Props) {
  const web = useRef<WebView>(null);
  const [ready, setReady] = useState(false);
  const [paused, setPaused] = useState(false);
  const [buffering, setBuffering] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [overlay, setOverlay] = useState(true);
  const [position, setPosition] = useState(startAt);
  const [duration, setDuration] = useState(0);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastKeyDown = useRef<Record<string, number>>({});

  // A new video (next slot on a channel) is a fresh player: remount below.
  const html = useMemo(() => playerHtml(youtubeVideoId, startAt), [youtubeVideoId, startAt]);

  const showOverlay = useCallback(() => {
    setOverlay(true);
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setOverlay(false), OVERLAY_MS);
  }, []);

  useEffect(() => {
    setReady(false);
    setError(null);
    setBuffering(true);
    setPaused(false);
    setPosition(startAt);
    showOverlay();
    return () => {
      if (hideTimer.current) clearTimeout(hideTimer.current);
    };
  }, [youtubeVideoId, startAt, showOverlay]);

  const run = useCallback((name: string, arg = 0) => {
    web.current?.injectJavaScript(`window.cmd && window.cmd(${JSON.stringify(name)}, ${Number(arg)}); true;`);
  }, []);

  const onMessage = useCallback(
    (e: WebViewMessageEvent) => {
      let m: { t: string; s?: number; pos?: number; dur?: number; code?: number };
      try {
        m = JSON.parse(e.nativeEvent.data);
      } catch {
        return;
      }
      if (m.t === "ready") setReady(true);
      else if (m.t === "time") {
        setPosition(m.pos ?? 0);
        setDuration(m.dur ?? 0);
        onProgress?.(m.pos ?? 0, m.dur ?? 0);
      } else if (m.t === "state") {
        // -1 unstarted, 0 ended, 1 playing, 2 paused, 3 buffering, 5 cued
        setBuffering(m.s === 3 || m.s === -1);
        setPaused(m.s === 2);
        if (m.s === 0) onEnded?.();
      } else if (m.t === "error") {
        setError(describeError(m.code ?? 0));
      }
    },
    [onEnded, onProgress]
  );

  const handleKey = useCallback(
    (key: string) => {
      if (onRemoteKey?.(key)) return;
      showOverlay();
      if (error) return;
      if (key === "select" || key === "playPause") run("toggle");
      else if (key === "play") run("play");
      else if (key === "pause") run("pause");
      else if (mode === "vod" && (key === "left" || key === "rewind")) run("seekBy", -SEEK_SECONDS);
      else if (mode === "vod" && (key === "right" || key === "fastForward")) run("seekBy", SEEK_SECONDS);
    },
    [error, mode, onRemoteKey, run, showOverlay]
  );

  useTVEventHandler((evt: HWEvent) => {
    const key = evt.eventType;
    if (key === "focus" || key === "blur" || key === "pan" || key.startsWith("long")) return;
    // Same press handling as TVPlayer: seek keys act on key-down so holding
    // repeats, everything else on key-up.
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
  const progress = duration > 0 ? Math.min(1, position / duration) : 0;
  const overlayVisible = overlay || paused || Boolean(error);

  return (
    <View style={styles.container}>
      {/* The WebView never takes focus: the remote is handled above, not by the page. */}
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <WebView
          key={`${youtubeVideoId}#${Math.floor(startAt)}`}
          ref={web}
          // A real https origin: YouTube refuses embeds that send no referrer.
          source={{ html, baseUrl: API_URL }}
          originWhitelist={["*"]}
          style={styles.web}
          focusable={false}
          javaScriptEnabled
          domStorageEnabled
          mediaPlaybackRequiresUserAction={false}
          allowsInlineMediaPlayback
          allowsFullscreenVideo={false}
          setSupportMultipleWindows={false}
          overScrollMode="never"
          scrollEnabled={false}
          onMessage={onMessage}
          onError={() => setError(describeError(-1))}
        />
      </View>

      {(buffering || !ready) && !error ? (
        <View style={styles.center} pointerEvents="none">
          <ActivityIndicator color={COLORS.accent} size="large" />
        </View>
      ) : null}

      {error ? (
        <View style={[styles.center, styles.errorBg]}>
          <Text style={styles.errorTitle}>{error}</Text>
          <Text style={styles.errorHint}>Press Back to return.</Text>
        </View>
      ) : null}

      {overlayVisible && !error ? (
        <View style={styles.overlay} pointerEvents="none">
          <View style={styles.top}>
            {live ? (
              <View style={styles.liveBadge}>
                <Text style={styles.liveText}>LIVE</Text>
              </View>
            ) : null}
            <View style={styles.titles}>
              <Text style={styles.title} numberOfLines={1}>
                {title}
              </Text>
              {subtitle ? (
                <Text style={styles.subtitle} numberOfLines={1}>
                  {subtitle}
                </Text>
              ) : null}
            </View>
          </View>
          <View style={styles.bottom}>
            {!live ? (
              <View style={styles.progressRow}>
                <Text style={styles.time}>{formatDuration(position) || "0:00"}</Text>
                <View style={styles.track}>
                  <View style={[styles.fill, { width: `${progress * 100}%` }]} />
                </View>
                <Text style={styles.time}>{formatDuration(duration)}</Text>
              </View>
            ) : null}
            <Text style={styles.hint}>
              {paused ? "Paused  ·  " : ""}
              {hint ?? ""}
            </Text>
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#000" },
  web: { flex: 1, backgroundColor: "#000" },
  center: { ...StyleSheet.absoluteFillObject, alignItems: "center", justifyContent: "center" },
  errorBg: { backgroundColor: COLORS.black, gap: 12 },
  errorTitle: { color: COLORS.white, fontSize: 34, fontWeight: "800", textAlign: "center", paddingHorizontal: 120 },
  errorHint: { color: COLORS.textMuted, fontSize: 22 },
  overlay: { ...StyleSheet.absoluteFillObject, justifyContent: "space-between" },
  top: {
    flexDirection: "row",
    alignItems: "center",
    gap: 18,
    paddingHorizontal: SAFE.x,
    paddingTop: SAFE.y,
    paddingBottom: 48,
    backgroundColor: "rgba(0,0,0,0.6)",
  },
  liveBadge: { backgroundColor: COLORS.live, paddingHorizontal: 12, paddingVertical: 5 },
  liveText: { color: "#fff", fontSize: 18, fontWeight: "800", letterSpacing: 2 },
  titles: { flex: 1 },
  title: { color: COLORS.white, fontSize: 34, fontWeight: "800" },
  subtitle: { color: COLORS.textSecondary, fontSize: 22, marginTop: 4 },
  bottom: {
    paddingHorizontal: SAFE.x,
    paddingBottom: SAFE.y,
    paddingTop: 48,
    backgroundColor: "rgba(0,0,0,0.6)",
    gap: 14,
  },
  progressRow: { flexDirection: "row", alignItems: "center", gap: 18 },
  time: { color: COLORS.white, fontSize: 20, fontVariant: ["tabular-nums"], minWidth: 78, textAlign: "center" },
  track: { flex: 1, height: 6, backgroundColor: "rgba(255,255,255,0.25)" },
  fill: { height: 6, backgroundColor: COLORS.accent },
  hint: { color: COLORS.textSecondary, fontSize: 20 },
});
