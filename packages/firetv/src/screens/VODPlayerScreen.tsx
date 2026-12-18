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
import { fireAdBeacon, useWatchBeat } from "../lib/watchBeat";
import { episodeLabel, isPaidPlan, type VideoDetail } from "../lib/types";
import { useAuthStore } from "../store/authStore";

type Props = StackScreenProps<RootStackParamList, "VODPlayer">;

const SAVE_EVERY_SECONDS = 10;

interface VodAd {
  hlsUrl: string | null;
  durationSeconds?: number | null;
  advertiserName?: string | null;
  beaconUrl?: string | null;
}
interface AdBreak {
  ads: VodAd[];
  idx: number;
  /** Where the show picks up after the break. */
  resumeAt: number;
}

export function VODPlayerScreen({ route, navigation }: Props) {
  const { videoId, queue } = route.params;
  const plan = useAuthStore((s) => s.user?.plan);
  const [video, setVideo] = useState<VideoDetail | null>(null);
  const [startAt, setStartAt] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [shop, setShop] = useState<ShopItem[]>([]);
  const [shopOpen, setShopOpen] = useState(false);
  const latest = useRef({ position: 0, duration: 0, savedAt: 0 });
  // Tubi-style ad breaks: a pod before the show and one at each natural pause.
  const [adBreak, setAdBreak] = useState<AdBreak | null>(null);
  const [adLeft, setAdLeft] = useState(0);
  const midrolls = useRef<Array<{ atSeconds: number; ads: VodAd[] }>>([]);
  // Bumped after each break so the show reloads at the right spot.
  const [contentKey, setContentKey] = useState(0);
  const markPlaying = useWatchBeat({ kind: "vod", videoId });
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
      api
        .get<{ prerollPod?: VodAd[]; preroll?: VodAd | null; midrolls?: Array<{ atSeconds: number; ads: VodAd[] }> }>(
          `/api/ads/vod?videoId=${encodeURIComponent(videoId)}&count=play`
        )
        .catch(() => null),
    ]).then(([d, resume, p, ads]) => {
      if (cancelled) return;
      // Ads run on our own uploaded videos (not YouTube titles).
      if (d?.video?.hls_url && ads) {
        const first = (ads.prerollPod?.length ? ads.prerollPod : ads.preroll ? [ads.preroll] : []).filter((a) => a.hlsUrl);
        midrolls.current = (ads.midrolls ?? [])
          .map((m) => ({ atSeconds: m.atSeconds, ads: m.ads.filter((a) => a.hlsUrl) }))
          .filter((m) => m.ads.length && m.atSeconds > resume + 5);
        if (first.length) setAdBreak({ ads: first, idx: 0, resumeAt: resume });
      }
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
      // A mid-roll break is due: stop here and play it.
      const due = midrolls.current.filter((m) => position >= m.atSeconds);
      if (due.length) {
        midrolls.current = midrolls.current.filter((m) => position < m.atSeconds);
        setAdBreak({ ads: due[due.length - 1].ads, idx: 0, resumeAt: position });
      }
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

  const breakRef = useRef<AdBreak | null>(null);
  breakRef.current = adBreak;
  const nextAd = useCallback(() => {
    const b = breakRef.current;
    if (!b) return;
    setAdLeft(0);
    if (b.idx + 1 < b.ads.length) {
      setAdBreak({ ...b, idx: b.idx + 1 });
      return;
    }
    setAdBreak(null);
    setStartAt(b.resumeAt);
    setContentKey((k) => k + 1);
  }, []);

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

  const ad = adBreak ? adBreak.ads[adBreak.idx] : null;
  if (adBreak && ad?.hlsUrl) {
    const clock = `${Math.floor(adLeft / 60)}:${String(Math.floor(adLeft % 60)).padStart(2, "0")}`;
    return (
      <View style={styles.fill}>
        <TVPlayer
          key={`ad:${adBreak.resumeAt}:${adBreak.idx}`}
          hlsUrl={ad.hlsUrl}
          mode="ad"
          onStarted={() => fireAdBeacon(ad.beaconUrl)}
          onPlaybackTick={(pos, dur) => setAdLeft(Math.max(0, (dur || ad.durationSeconds || 0) - pos))}
          onEnded={nextAd}
          onFatal={nextAd}
        />
        <View style={styles.adCounter} pointerEvents="none">
          <Text style={styles.adCounterText}>
            {`Ad ${adBreak.idx + 1} of ${adBreak.ads.length}${adLeft > 0 ? ` \u00B7 ${clock}` : ""}`}
          </Text>
        </View>
      </View>
    );
  }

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
          onProgress={(pos, dur) => {
            markPlaying(pos, dur);
            onProgress(pos, dur);
          }}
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
        key={`content:${contentKey}`}
        hlsUrl={video.hls_url}
        mode="vod"
        onPlaybackTick={markPlaying}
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
  adCounter: { position: "absolute", top: 40, right: 48, backgroundColor: "rgba(0,0,0,0.8)", paddingHorizontal: 16, paddingVertical: 8 },
  adCounterText: { color: "#fff", fontSize: 22, fontWeight: "700" },
});
