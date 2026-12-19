import { useCallback, useEffect, useRef } from "react";
import { AppState } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { api } from "./api";
import { API_URL, TV_PLATFORM } from "./constants";

/**
 * Watch time for the admin dashboard: while a video plays, check in with the
 * server every 30 seconds with how long it actually played. Ads don't count.
 */
export interface WatchTarget {
  kind: "vod" | "live";
  videoId?: string | null;
  channelId?: string | null;
}

function uuid(): string {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

const ANON_KEY = "itv_anon_id";
let anonCache: string | null = null;
async function anonId(): Promise<string> {
  if (anonCache) return anonCache;
  try {
    let id = await AsyncStorage.getItem(ANON_KEY);
    if (!id) {
      id = uuid();
      await AsyncStorage.setItem(ANON_KEY, id);
    }
    anonCache = id;
  } catch {
    anonCache = uuid();
  }
  return anonCache;
}

/**
 * Returns `markPlaying(position?, duration?)`: call it from the player's
 * progress callback (about once a second while the video plays).
 */
export function useWatchBeat(target: WatchTarget | null) {
  const lastPlayingAt = useRef(0);
  const pos = useRef<{ position: number; duration: number } | null>(null);
  const key = target ? `${target.kind}:${target.videoId ?? ""}:${target.channelId ?? ""}` : "";

  const markPlaying = useCallback((position?: number, duration?: number) => {
    lastPlayingAt.current = Date.now();
    if (position != null && duration != null && duration > 0) pos.current = { position, duration };
  }, []);

  useEffect(() => {
    if (!target) return;
    const sessionId = uuid();
    let pending = 0;
    let last = Date.now();
    pos.current = null;

    const send = () => {
      if (pending <= 0) return;
      const seconds = Math.round(pending);
      pending = 0;
      const p = target.kind === "vod" ? pos.current : null;
      void anonId().then((anon) =>
        api
          .post("/api/watch/beat", {
            sessionId,
            anonId: anon,
            app: "influence",
            platform: TV_PLATFORM,
            kind: target.kind,
            videoId: target.videoId ?? null,
            channelId: target.channelId ?? null,
            seconds: Math.min(600, seconds),
            ...(p ? { position: Math.floor(p.position), duration: Math.floor(p.duration) } : {}),
          })
          .catch(() => undefined)
      );
    };

    // Every 5s, add the time it was actually playing.
    const tick = setInterval(() => {
      const now = Date.now();
      if (now - lastPlayingAt.current < 3000) pending += Math.min(10, (now - last) / 1000);
      last = now;
    }, 5000);
    const flush = setInterval(send, 30000);
    const sub = AppState.addEventListener("change", (s) => {
      if (s !== "active") send();
    });
    return () => {
      clearInterval(tick);
      clearInterval(flush);
      sub.remove();
      send();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return markPlaying;
}

const fired = new Set<string>();
/** Count an ad view when it actually starts playing (once per beacon). */
export function fireAdBeacon(url: string | null | undefined): void {
  if (!url || fired.has(url)) return;
  fired.add(url);
  if (fired.size > 200) fired.clear();
  const full = url.startsWith("http") ? url : `${API_URL}${url}`;
  void fetch(full, { method: "GET", credentials: "omit" }).catch(() => undefined);
}
