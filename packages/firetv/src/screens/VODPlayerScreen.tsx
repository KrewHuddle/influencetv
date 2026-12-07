import React, { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import type { StackScreenProps } from "@react-navigation/stack";
import type { RootStackParamList } from "../navigation/RootNavigator";
import { Paywall } from "../components/Paywall";
import { TVPlayer } from "../components/TVPlayer";
import { YouTubeTVPlayer } from "../components/YouTubeTVPlayer";
import { api } from "../lib/api";
import { COLORS } from "../lib/constants";
import { getResumePosition, saveResumePosition } from "../lib/progress";
import { isPaidPlan, type VideoDetail } from "../lib/types";
import { useAuthStore } from "../store/authStore";

type Props = StackScreenProps<RootStackParamList, "VODPlayer">;

const SAVE_EVERY_SECONDS = 10;

export function VODPlayerScreen({ route, navigation }: Props) {
  const { videoId } = route.params;
  const plan = useAuthStore((s) => s.user?.plan);
  const [video, setVideo] = useState<VideoDetail | null>(null);
  const [startAt, setStartAt] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const latest = useRef({ position: 0, duration: 0, savedAt: 0 });

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      api.get<{ video: VideoDetail }>(`/api/videos/${videoId}`).catch(() => null),
      getResumePosition(videoId),
    ]).then(([d, resume]) => {
      if (cancelled) return;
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
      }
    },
    [videoId]
  );

  // Save once more when leaving, so Back mid-video resumes at the right spot.
  useEffect(
    () => () => {
      const { position, duration } = latest.current;
      if (position > 0 && (duration <= 0 || position < duration - 15)) {
        void saveResumePosition(videoId, position);
      }
    },
    [videoId]
  );

  const onEnded = useCallback(() => {
    latest.current.position = 0;
    void saveResumePosition(videoId, 0);
    navigation.goBack();
  }, [navigation, videoId]);

  if (!loaded) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={COLORS.accent} size="large" />
      </View>
    );
  }

  if (video?.is_premium && !isPaidPlan(plan)) return <Paywall what="video" />;

  if (video?.youtube_video_id) {
    return (
      <YouTubeTVPlayer
        youtubeVideoId={video.youtube_video_id}
        mode="vod"
        title={video.title}
        subtitle={video.youtube_channel_title ?? video.creator_name ?? undefined}
        startAt={startAt}
        hint={"\u25C0 \u25B6  Skip 10 seconds   \u00B7   Select  Play / Pause"}
        onProgress={onProgress}
        onEnded={onEnded}
      />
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
    <TVPlayer
      hlsUrl={video.hls_url}
      mode="vod"
      title={video.title}
      subtitle={video.creator_name ?? undefined}
      startAt={startAt}
      hint={"\u25C0 \u25B6  Skip 10 seconds   \u00B7   Select  Play / Pause"}
      onProgress={onProgress}
      onEnded={onEnded}
    />
  );
}

const styles = StyleSheet.create({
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
