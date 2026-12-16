import React, { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import type { StackScreenProps } from "@react-navigation/stack";
import type { RootStackParamList } from "../navigation/RootNavigator";
import { Paywall } from "../components/Paywall";
import { TVPlayer } from "../components/TVPlayer";
import { YouTubeTVPlayer } from "../components/YouTubeTVPlayer";
import { ShopPanel, ShopTag, type ShopItem } from "../components/ShopPanel";
import { api } from "../lib/api";
import { COLORS } from "../lib/constants";
import { getResumePosition, saveRecent, saveResumePosition } from "../lib/progress";
import { episodeLabel, isPaidPlan, type VideoDetail } from "../lib/types";
import { useAuthStore } from "../store/authStore";

type Props = StackScreenProps<RootStackParamList, "VODPlayer">;

const SAVE_EVERY_SECONDS = 10;

export function VODPlayerScreen({ route, navigation }: Props) {
  const { videoId, queue } = route.params;
  const plan = useAuthStore((s) => s.user?.plan);
  const [video, setVideo] = useState<VideoDetail | null>(null);
  const [startAt, setStartAt] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [shop, setShop] = useState<ShopItem[]>([]);
  const [shopOpen, setShopOpen] = useState(false);
  const latest = useRef({ position: 0, duration: 0, savedAt: 0 });
  // For the Continue Watching row.
  const meta = useRef<{ title: string; thumbnail_url?: string | null; subtitle?: string | null } | null>(null);
  const remember = useCallback(
    (position: number, duration: number) => {
      if (meta.current) void saveRecent({ id: videoId, ...meta.current, position, duration });
    },
    [videoId]
  );

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      api.get<{ video: VideoDetail }>(`/api/videos/${videoId}`).catch(() => null),
      getResumePosition(videoId),
      api
        .get<{ products: { product_id: string; title: string; base_price_cents: number; thumbnail_url?: string | null }[] }>(
          `/api/videos/${videoId}/products`
        )
        .catch(() => null),
    ]).then(([d, resume, p]) => {
      if (cancelled) return;
      setShop(
        (p?.products ?? []).map((x) => ({
          id: x.product_id,
          title: x.title,
          priceCents: x.base_price_cents,
          thumbnail: x.thumbnail_url,
        }))
      );
      setVideo(d?.video ?? null);
      setStartAt(resume);
      setLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, [videoId]);

  const onProgress = useCallback(
    (position: number, duration: number) => {
      const l = latest.current;
      l.position = position;
      l.duration = duration;
      if (Math.abs(position - l.savedAt) >= SAVE_EVERY_SECONDS) {
        l.savedAt = position;
        void saveResumePosition(videoId, position);
        remember(position, duration);
      }
    },
    [videoId, remember]
  );

  // Save once more when leaving, so Back mid-video resumes at the right spot.
  useEffect(
    () => () => {
      const { position, duration } = latest.current;
      if (position > 0 && (duration <= 0 || position < duration - 15)) {
        void saveResumePosition(videoId, position);
      }
      remember(position, duration);
    },
    [videoId, remember]
  );

  const onEnded = useCallback(() => {
    latest.current.position = 0;
    void saveResumePosition(videoId, 0);
    remember(0, latest.current.duration);
    // Next episode, if this was played from a show.
    if (queue?.length) navigation.replace("VODPlayer", { videoId: queue[0], queue: queue.slice(1) });
    else navigation.goBack();
  }, [navigation, videoId, queue]);

  if (!loaded) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={COLORS.accent} size="large" />
      </View>
    );
  }

  if (video?.is_premium && !isPaidPlan(plan)) return <Paywall what="video" />;

  // Down opens the shop, Up closes it.
  const onRemoteKey = (key: string) => {
    if (!shop.length) return false;
    if (key === "down" && !shopOpen) {
      setShopOpen(true);
      return true;
    }
    if ((key === "up" || key === "back") && shopOpen) {
      setShopOpen(false);
      return true;
    }
    return false;
  };
  const shopLayer = shop.length ? shopOpen ? <ShopPanel items={shop} videoId={videoId} /> : <ShopTag count={shop.length} /> : null;

  const subtitle = video?.episode
    ? [video.episode.showTitle, episodeLabel(video.episode.seasonNumber, video.episode.episodeNumber)]
        .filter(Boolean)
        .join(" \u00B7 ")
    : video?.youtube_channel_title?.trim() || video?.creator_name || undefined;
  if (video) meta.current = { title: video.title, thumbnail_url: video.thumbnail_url, subtitle: subtitle ?? null };
  const hint = queue?.length
    ? "\u25C0 \u25B6  Skip 10 seconds   \u00B7   Select  Play / Pause   \u00B7   Next episode plays after this"
    : "\u25C0 \u25B6  Skip 10 seconds   \u00B7   Select  Play / Pause";

  if (video && !video.hls_url && video.youtube_video_id) {
    return (
      <View style={styles.fill}>
        <YouTubeTVPlayer
          youtubeVideoId={video.youtube_video_id}
          mode="vod"
          title={video.title}
          subtitle={subtitle}
          startAt={startAt}
          hint={hint}
          onRemoteKey={onRemoteKey}
          onProgress={onProgress}
          onEnded={onEnded}
        />
        {shopLayer}
      </View>
    );
  }

  if (!video?.hls_url) {
    return (
      <View style={styles.center}>
        <Text style={styles.title}>This video isn\u2019t available</Text>
        <Text style={styles.hint}>Press Back to return.</Text>
      </View>
    );
  }

  return (
    <View style={styles.fill}>
      <TVPlayer
        hlsUrl={video.hls_url}
        mode="vod"
        title={video.title}
        subtitle={subtitle}
        startAt={startAt}
        hint={hint}
        onRemoteKey={onRemoteKey}
        onProgress={onProgress}
        onEnded={onEnded}
      />
      {shopLayer}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: "#000" },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.black,
    gap: 12,
  },
  title: { color: COLORS.white, fontSize: 36, fontWeight: "800" },
  hint: { color: COLORS.textMuted, fontSize: 22 },
});
