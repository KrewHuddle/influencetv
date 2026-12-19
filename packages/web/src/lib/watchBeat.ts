"use client";
import { useCallback, useEffect, useRef } from "react";
import { api } from "./api";

/**
 * While a video plays, check in with the server every 30 seconds with how long
 * it actually played. Powers the admin's watch-time and viewer numbers.
 */
export interface WatchTarget {
  kind: "vod" | "live";
  videoId?: string | null;
  channelId?: string | null;
  app?: "influence" | "transit";
}

export function anonId(): string {
  try {
    let id = localStorage.getItem("itv-anon");
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem("itv-anon", id);
    }
    return id;
  } catch {
    return "no-storage";
  }
}

/** Our Fire TV (Vega) app shows the website inside its web view. */
export function tvPlatform(): "web" | "firetv" {
  return typeof window !== "undefined" && (window as unknown as { ReactNativeWebView?: unknown }).ReactNativeWebView ? "firetv" : "web";
}

/**
 * For players that report progress by callback (the TV pages): returns
 * `markPlaying(position?, duration?)` to call about once a second while it plays.
 */
export function useWatchBeatTicks(target: WatchTarget | null) {
  const lastPlayingAt = useRef(0);
  const pos = useRef<{ position: number; duration: number } | null>(null);
  const key = target ? `${target.kind}:${target.videoId ?? ""}:${target.channelId ?? ""}` : "";
  const markPlaying = useCallback((position?: number, duration?: number) => {
    lastPlayingAt.current = Date.now();
    if (position != null && duration != null && Number.isFinite(duration) && duration > 0) pos.current = { position, duration };
  }, []);

  useEffect(() => {
    if (!target) return;
    const sessionId = crypto.randomUUID();
    const anon = anonId();
    let pending = 0;
    let last = Date.now();
    pos.current = null;
    const send = () => {
      if (pending <= 0) return;
      const p = target.kind === "vod" ? pos.current : null;
      const body = {
        sessionId,
        anonId: anon,
        app: target.app ?? "influence",
        platform: tvPlatform(),
        kind: target.kind,
        videoId: target.videoId ?? null,
        channelId: target.channelId ?? null,
        seconds: Math.min(600, Math.round(pending)),
        ...(p ? { position: Math.floor(p.position), duration: Math.floor(p.duration) } : {}),
      };
      pending = 0;
      void api.post("/api/watch/beat", body).catch(() => undefined);
    };
    const tick = setInterval(() => {
      const now = Date.now();
      if (now - lastPlayingAt.current < 3000) pending += Math.min(10, (now - last) / 1000);
      last = now;
    }, 5000);
    const flush = setInterval(send, 30000);
    const onHide = () => {
      if (document.visibilityState === "hidden") send();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      clearInterval(tick);
      clearInterval(flush);
      document.removeEventListener("visibilitychange", onHide);
      send();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return markPlaying;
}

export function useWatchBeat(
  target: WatchTarget | null,
  videoRef: React.RefObject<HTMLVideoElement | null>,
  /** False while an ad plays: ad time isn't watch time. */
  counting = true
) {
  const countingRef = useRef(counting);
  countingRef.current = counting;
  const key = target ? `${target.kind}:${target.videoId ?? ""}:${target.channelId ?? ""}` : "";

  useEffect(() => {
    if (!target) return;
    const sessionId = crypto.randomUUID();
    const anon = anonId();
    let pending = 0;
    let last = Date.now();

    const send = () => {
      const v = videoRef.current;
      if (pending <= 0) return;
      const body = {
        sessionId,
        anonId: anon,
        app: target.app ?? "influence",
        platform: tvPlatform(),
        kind: target.kind,
        videoId: target.videoId ?? null,
        channelId: target.channelId ?? null,
        seconds: Math.round(pending),
        ...(v && target.kind === "vod" && Number.isFinite(v.duration)
          ? { position: Math.floor(v.currentTime), duration: Math.floor(v.duration) }
          : {}),
      };
      pending = 0;
      void api.post("/api/watch/beat", body).catch(() => undefined);
    };

    // Every 5s add the time it was actually playing, in a visible tab.
    const tick = setInterval(() => {
      const now = Date.now();
      const v = videoRef.current;
      if (v && !v.paused && !v.ended && countingRef.current && document.visibilityState === "visible") {
        pending += Math.min(10, (now - last) / 1000);
      }
      last = now;
    }, 5000);
    const flush = setInterval(send, 30000);
    const onHide = () => {
      if (document.visibilityState === "hidden") send();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      clearInterval(tick);
      clearInterval(flush);
      document.removeEventListener("visibilitychange", onHide);
      send();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}
