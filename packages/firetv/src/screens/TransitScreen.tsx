import React, { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import type { StackScreenProps } from "@react-navigation/stack";
import type { RootStackParamList } from "../navigation/RootNavigator";
import { TVPlayer } from "../components/TVPlayer";
import { YouTubeTVPlayer } from "../components/YouTubeTVPlayer";
import { api } from "../lib/api";
import { COLORS } from "../lib/constants";
import { episodeLabel, type FeedItem } from "../lib/types";

type Props = StackScreenProps<RootStackParamList, "Transit">;

interface Feed {
  channel: { name: string };
  items: FeedItem[];
  nextOffset: number | null;
}

const PAGE = 20;

/**
 * Transit TV on the big screen: short videos back to back, like the phone
 * feed. Down = next, Up = previous; each one rolls into the next when it ends.
 */
export function TransitScreen({ route }: Props) {
  const { slug, startId } = route.params;
  const [items, setItems] = useState<FeedItem[]>([]);
  const [name, setName] = useState("Transit TV");
  const [index, setIndex] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const nextOffset = useRef<number | null>(0);
  const busy = useRef(false);

  const loadMore = useCallback(async () => {
    if (busy.current || nextOffset.current === null) return;
    busy.current = true;
    try {
      const d = await api.get<Feed>(
        `/api/channels/slug/${encodeURIComponent(slug)}/feed?offset=${nextOffset.current}&limit=${PAGE}`,
      );
      nextOffset.current = d.nextOffset;
      setName(d.channel?.name ?? "Transit TV");
      // Files play natively, YouTube-hosted videos in YouTube's player.
      const fresh = (d.items ?? []).filter((i) => i.hls_url || i.youtube_video_id);
      setItems((prev) => {
        const seen = new Set(prev.map((i) => i.id));
        return [...prev, ...fresh.filter((i) => !seen.has(i.id))];
      });
    } catch {
      nextOffset.current = null;
    } finally {
      busy.current = false;
      setLoaded(true);
    }
  }, [slug]);

  useEffect(() => {
    void loadMore();
  }, [loadMore]);

  // Start on the video the viewer picked from Home, once it has loaded.
  const started = useRef(!startId);
  useEffect(() => {
    if (started.current || !items.length) return;
    const at = items.findIndex((i) => i.id === startId);
    if (at >= 0) {
      setIndex(at);
      started.current = true;
    } else if (nextOffset.current === null) {
      started.current = true;
    } else {
      void loadMore();
    }
  }, [items, startId, loadMore]);

  // Keep a few videos ahead loaded.
  useEffect(() => {
    if (items.length && index >= items.length - 3) void loadMore();
  }, [index, items.length, loadMore]);

  const step = useCallback(
    (delta: number) => {
      setIndex((i) => {
        if (!items.length) return 0;
        const next = i + delta;
        if (next < 0) return 0;
        // Past the last one: start the feed over.
        if (next >= items.length) return nextOffset.current === null ? 0 : i;
        return next;
      });
    },
    [items.length],
  );

  const onRemoteKey = useCallback(
    (key: string) => {
      if (key === "down") step(1);
      else if (key === "up") step(-1);
      else return false;
      return true;
    },
    [step],
  );

  const onEnded = useCallback(() => step(1), [step]);

  if (!loaded) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={COLORS.accent} size="large" />
      </View>
    );
  }

  const item = items[index];
  if (!item || (!item.hls_url && !item.youtube_video_id)) {
    return (
      <View style={styles.center}>
        <Text style={styles.title}>{name}</Text>
        <Text style={styles.hint}>
          Nothing in the feed yet. Press Back to return.
        </Text>
      </View>
    );
  }

  const ep = episodeLabel(item.season_number, item.episode_number);
  const subtitle = item.show_title
    ? [item.show_title, ep].filter(Boolean).join(" · ")
    : (item.from_channel_name ?? undefined);

  const hint = "\u25B2 \u25BC  Previous / Next   \u00B7   Select  Play / Pause";
  if (!item.hls_url && item.youtube_video_id) {
    return (
      <YouTubeTVPlayer
        key={item.id}
        youtubeVideoId={item.youtube_video_id}
        mode="vod"
        title={item.title}
        subtitle={subtitle ?? name}
        hint={hint}
        onRemoteKey={onRemoteKey}
        onEnded={onEnded}
      />
    );
  }

  return (
    <TVPlayer
      hlsUrl={item.hls_url!}
      mode="vod"
      title={item.title}
      subtitle={subtitle}
      header={
        <View style={styles.badge}>
          <Text style={styles.badgeText}>{name.toUpperCase()}</Text>
        </View>
      }
      hint={"▲ ▼  Previous / Next   ·   Select  Play / Pause"}
      onRemoteKey={onRemoteKey}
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
  badge: {
    alignSelf: "flex-start",
    backgroundColor: COLORS.accent,
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 2,
  },
  badgeText: {
    color: COLORS.onAccent,
    fontSize: 15,
    fontWeight: "800",
    letterSpacing: 1,
  },
});
