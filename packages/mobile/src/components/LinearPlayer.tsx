import React, { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { Image } from "expo-image";
import { api } from "@/lib/api";
import { C } from "@/lib/theme";
import type { Channel, NowPlaying } from "@/lib/types";
import { HlsPlayer } from "./HlsPlayer";
import { YouTubePlayer } from "./YouTubePlayer";

/**
 * A channel as it airs right now, like the website's player: the channel's
 * stream, or (for a YouTube slot or a playlist channel) the title itself,
 * joined at the right moment.
 */
export function LinearPlayer({
  channel,
  muted,
  onNowPlaying,
  style,
}: {
  channel: Channel;
  muted?: boolean;
  onNowPlaying?: (n: NowPlaying | null) => void;
  style?: StyleProp<ViewStyle>;
}) {
  const [now, setNow] = useState<NowPlaying | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [tick, setTick] = useState(0);
  const report = useRef(onNowPlaying);
  report.current = onNowPlaying;

  useEffect(() => {
    let cancelled = false;
    api
      .get<{ item: NowPlaying | null }>(`/api/channels/${channel.id}/now-playing`)
      .then((d) => {
        if (cancelled) return;
        setNow(d.item);
        report.current?.(d.item);
      })
      .catch(() => undefined)
      .finally(() => !cancelled && setLoaded(true));
    return () => {
      cancelled = true;
    };
  }, [channel.id, tick]);

  // Check again every 30s, and right when the current programme ends.
  useEffect(() => {
    const remaining = now?.remainingSeconds;
    const wait = remaining != null && remaining < 30 ? (remaining + 1) * 1000 : 30_000;
    const t = setTimeout(() => setTick((n) => n + 1), wait);
    return () => clearTimeout(t);
  }, [now, tick]);

  // Join each programme once: later polls report a later offset, and
  // following them would restart the player.
  const key = now ? (now.key ?? now.youtubeVideoId ?? now.hlsUrl ?? "stream") : "none";
  const join = useRef<{ key: string; at: number }>({ key: "", at: 0 });
  if (join.current.key !== key) join.current = { key, at: now?.elapsedSeconds ?? 0 };
  const at = join.current.at;

  if (!loaded) return <View style={[styles.box, style]} />;

  if (now?.adBreak) {
    return (
      <View style={[styles.box, styles.center, style]}>
        {now.thumbnail ? <Image source={now.thumbnail} style={StyleSheet.absoluteFill} contentFit="cover" /> : null}
        <View style={styles.breakCard}>
          <Text style={styles.breakText}>{now.title}</Text>
        </View>
      </View>
    );
  }
  if (now?.youtubeVideoId) {
    return <YouTubePlayer key={key} videoId={now.youtubeVideoId} startAt={at} live style={[styles.box, style]} onEnd={() => setTick((n) => n + 1)} />;
  }
  if (now?.hlsUrl) {
    return (
      <HlsPlayer
        key={key}
        url={now.hlsUrl}
        title={now.title}
        image={now.thumbnail}
        startAt={at}
        muted={muted}
        nativeControls={false}
        onEnd={() => setTick((n) => n + 1)}
        watch={{ kind: "live", channelId: channel.id, videoId: now.videoId ?? null }}
        style={[styles.box, style]}
      />
    );
  }
  if (channel.hls_output_url) {
    return (
      <HlsPlayer
        url={channel.hls_output_url}
        title={now?.title ?? channel.name}
        image={channel.thumbnail_url}
        live
        muted={muted}
        style={[styles.box, style]}
        watch={{ kind: "live", channelId: channel.id, videoId: now?.videoId ?? null }}
      />
    );
  }
  return (
    <View style={[styles.box, styles.center, style]}>
      <Text style={styles.off}>{channel.name} is off the air right now.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { width: "100%", aspectRatio: 16 / 9, backgroundColor: "#000" },
  center: { alignItems: "center", justifyContent: "center" },
  off: { color: C.muted, fontSize: 15 },
  breakCard: { backgroundColor: C.scrim, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 6 },
  breakText: { color: "#fff", fontSize: 15, fontWeight: "700" },
});
