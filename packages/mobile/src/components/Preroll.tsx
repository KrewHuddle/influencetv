import React, { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { HlsPlayer } from "@/components/HlsPlayer";
import { Loading } from "@/components/ui";
import { fetchAdPlan, fireBeacon, type HouseAd } from "@/lib/ads";
import { showAdmobInterstitial } from "@/lib/admob";
import { C } from "@/lib/theme";

type Stage = "checking" | "ad" | "show";

interface RenderArgs {
  /** Where the show should start (or resume after a mid-roll), in seconds. */
  startAt: number;
  /** Pass to the show's player: lets mid-roll breaks cut in on time. */
  onProgress: (position: number, duration: number) => void;
}

/**
 * Ad breaks around a video, Tubi-style: a pod of our own ads before it and at
 * natural pauses about every 12 minutes, with "Ad 1 of 3 · 0:45" on screen.
 * With no ad of our own before the video, a Google AdMob ad when that's set
 * up. `render` draws the show's player.
 */
export function Preroll({
  videoId,
  startAt,
  onProgress,
  style,
  render,
}: {
  videoId: string;
  startAt: number;
  onProgress?: (position: number, duration: number) => void;
  style?: StyleProp<ViewStyle>;
  render: (args: RenderArgs) => React.ReactNode;
}) {
  const [stage, setStage] = useState<Stage>("checking");
  const [pod, setPod] = useState<HouseAd[]>([]);
  const [idx, setIdx] = useState(0);
  const [adPos, setAdPos] = useState(0);
  const [resumeAt, setResumeAt] = useState(startAt);
  const midrolls = useRef<Array<{ atSeconds: number; ads: HouseAd[] }>>([]);
  const started = useRef(false);
  const beaconed = useRef(new Set<string>());

  useEffect(() => {
    let cancelled = false;
    setStage("checking");
    void (async () => {
      const plan = await fetchAdPlan(videoId);
      if (cancelled) return;
      midrolls.current = plan.midrolls.filter((m) => m.atSeconds > startAt + 5);
      if (plan.preroll.length) {
        setPod(plan.preroll);
        setIdx(0);
        setStage("ad");
        return;
      }
      await showAdmobInterstitial();
      if (!cancelled) setStage("show");
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoId]);

  const next = useCallback(() => {
    started.current = false;
    setAdPos(0);
    if (idx + 1 < pod.length) setIdx(idx + 1);
    else setStage("show");
  }, [idx, pod.length]);

  // An ad that won't load is skipped, never left in the way of the video.
  useEffect(() => {
    if (stage !== "ad") return;
    started.current = false;
    const t = setTimeout(() => {
      if (!started.current) next();
    }, 8000);
    return () => clearTimeout(t);
  }, [stage, idx, next]);

  const onShowProgress = useCallback(
    (pos: number, dur: number) => {
      onProgress?.(pos, dur);
      const due = midrolls.current.filter((m) => pos >= m.atSeconds);
      if (!due.length) return;
      midrolls.current = midrolls.current.filter((m) => pos < m.atSeconds);
      setResumeAt(pos);
      setPod(due[due.length - 1].ads);
      setIdx(0);
      setAdPos(0);
      setStage("ad");
    },
    [onProgress]
  );

  if (stage === "show") return <>{render({ startAt: resumeAt, onProgress: onShowProgress })}</>;
  const ad = pod[idx];
  if (stage === "checking" || !ad) {
    return (
      <View style={[style, styles.center]}>
        <Loading />
      </View>
    );
  }
  const left = Math.max(0, Math.ceil(pod.slice(idx).reduce((n, a) => n + a.durationSeconds, 0) - adPos));
  return (
    <View style={style}>
      <HlsPlayer
        key={`${idx}:${ad.creativeVideoId}`}
        url={ad.hlsUrl}
        title="Advertisement"
        nativeControls={false}
        showCast={false}
        style={StyleSheet.absoluteFill}
        onProgress={(pos) => {
          if (pos > 0.2) {
            started.current = true;
            if (ad.beaconUrl && !beaconed.current.has(ad.beaconUrl)) {
              beaconed.current.add(ad.beaconUrl);
              fireBeacon(ad.beaconUrl);
            }
          }
          setAdPos(pos);
        }}
        onEnd={next}
      />
      <View style={styles.badge} pointerEvents="none">
        <Text style={styles.badgeText}>
          Ad {idx + 1} of {pod.length} · {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}
          {ad.advertiserName ? ` · ${ad.advertiserName}` : ""}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: "center", justifyContent: "center", backgroundColor: "#000" },
  badge: { position: "absolute", left: 10, bottom: 10, backgroundColor: "rgba(0,0,0,0.7)", paddingHorizontal: 8, paddingVertical: 4 },
  badgeText: { color: C.text ?? "#fff", fontSize: 12, fontWeight: "700" },
});
