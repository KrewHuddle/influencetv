import React, { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { HlsPlayer } from "@/components/HlsPlayer";
import { Loading } from "@/components/ui";
import { fetchPreroll, fireBeacon, type HouseAd } from "@/lib/ads";
import { showAdmobInterstitial } from "@/lib/admob";
import { C } from "@/lib/theme";

type Stage = "checking" | "ad" | "done";

/**
 * Plays an ad before a video: our own ad when one is booked, otherwise a
 * Google AdMob ad when that's set up, otherwise nothing. Then `children`.
 */
export function Preroll({ videoId, style, children }: { videoId: string; style?: StyleProp<ViewStyle>; children: React.ReactNode }) {
  const [stage, setStage] = useState<Stage>("checking");
  const [ad, setAd] = useState<HouseAd | null>(null);
  const [left, setLeft] = useState(0);
  const started = useRef(false);

  // An ad that won't load is skipped, never left in the way of the video.
  useEffect(() => {
    if (stage !== "ad") return;
    const t = setTimeout(() => {
      if (!started.current) setStage("done");
    }, 8000);
    return () => clearTimeout(t);
  }, [stage]);

  useEffect(() => {
    let cancelled = false;
    setStage("checking");
    void (async () => {
      const own = await fetchPreroll(videoId);
      if (cancelled) return;
      if (own) {
        setAd(own);
        setLeft(Math.round(own.durationSeconds));
        setStage("ad");
        return;
      }
      await showAdmobInterstitial();
      if (!cancelled) setStage("done");
    })();
    return () => {
      cancelled = true;
    };
  }, [videoId]);

  if (stage === "done") return <>{children}</>;
  if (stage === "checking" || !ad) {
    return (
      <View style={[style, styles.center]}>
        <Loading />
      </View>
    );
  }
  return (
    <View style={style}>
      <HlsPlayer
        url={ad.hlsUrl}
        title="Advertisement"
        nativeControls={false}
        showCast={false}
        style={StyleSheet.absoluteFill}
        onProgress={(pos, dur) => {
          if (pos > 0.2) started.current = true;
          if (pos > 0.2 && ad.beaconUrl) {
            fireBeacon(ad.beaconUrl);
            setAd({ ...ad, beaconUrl: null }); // once
          }
          setLeft(Math.max(0, Math.ceil((dur || ad.durationSeconds) - pos)));
        }}
        onEnd={() => setStage("done")}
      />
      <View style={styles.badge} pointerEvents="none">
        <Text style={styles.badgeText}>
          Ad{ad.advertiserName ? ` · ${ad.advertiserName}` : ""} · {left}s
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
