import { useEffect, useRef } from "react";
import { AppState, Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { api } from "./api";

/**
 * While a video plays, check in with Influence TV every 30 seconds with how
 * long it actually played. Powers the network's watch-time numbers.
 */
export interface WatchTarget {
  kind: "vod" | "live";
  videoId?: string | null;
  channelId?: string | null;
}

const uuid = () =>
  "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });

let anon: string | null = null;
export async function anonId(): Promise<string> {
  if (anon) return anon;
  try {
    anon = (await AsyncStorage.getItem("itv-anon")) ?? uuid();
    await AsyncStorage.setItem("itv-anon", anon);
  } catch {
    anon = uuid();
  }
  return anon;
}

export function useWatchBeat(
  target: WatchTarget | null | undefined,
  /** Reads whether it's playing right now, and where. */
  read: () => { playing: boolean; position?: number; duration?: number }
) {
  const readRef = useRef(read);
  readRef.current = read;
  const key = target ? `${target.kind}:${target.videoId ?? ""}:${target.channelId ?? ""}` : "";

  useEffect(() => {
    if (!target) return;
    const sessionId = uuid();
    let pending = 0;
    let last = Date.now();
    const send = () => {
      if (pending <= 0) return;
      const s = readRef.current();
      const seconds = Math.round(pending);
      pending = 0;
      void anonId().then((a) =>
        api
          .post("/api/watch/beat", {
            sessionId,
            anonId: a,
            app: "influence",
            platform: Platform.OS === "ios" ? "ios" : "android",
            kind: target.kind,
            videoId: target.videoId ?? null,
            channelId: target.channelId ?? null,
            seconds,
            ...(target.kind === "vod" && s.duration ? { position: Math.floor(s.position ?? 0), duration: Math.floor(s.duration) } : {}),
          })
          .catch(() => undefined)
      );
    };
    const tick = setInterval(() => {
      const now = Date.now();
      if (readRef.current().playing) pending += Math.min(10, (now - last) / 1000);
      last = now;
    }, 5000);
    const flush = setInterval(send, 30000);
    const sub = AppState.addEventListener("change", (st) => {
      if (st !== "active") send();
    });
    return () => {
      clearInterval(tick);
      clearInterval(flush);
      sub.remove();
      send();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}
