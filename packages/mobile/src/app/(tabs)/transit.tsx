import React, { useCallback, useEffect, useRef, useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, View, type ListViewToken } from "react-native";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { Image } from "expo-image";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { HlsPlayer } from "@/components/HlsPlayer";
import { YouTubePlayer } from "@/components/YouTubePlayer";
import { Kicker, Loading, Message, Scrim } from "@/components/ui";
import { api } from "@/lib/api";
import { TRANSIT_SLUG } from "@/lib/config";
import { C, PAD } from "@/lib/theme";
import { episodeLabel, type FeedItem } from "@/lib/types";

interface Feed {
  channel: { name: string };
  items: FeedItem[];
  nextOffset: number | null;
}

const PAGE = 12;

/** Transit TV: short videos, one per screen. Swipe up for the next. */
export default function Transit() {
  const { start } = useLocalSearchParams<{ start?: string }>();
  const insets = useSafeAreaInsets();
  const [items, setItems] = useState<FeedItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [height, setHeight] = useState(0);
  const [active, setActive] = useState(0);
  const [paused, setPaused] = useState(false);
  const [focused, setFocused] = useState(true);
  const next = useRef<number | null>(0);
  const busy = useRef(false);
  const list = useRef<FlatList<FeedItem>>(null);

  const loadMore = useCallback(async (): Promise<FeedItem[]> => {
    if (busy.current || next.current === null) return [];
    busy.current = true;
    try {
      const d = await api.get<Feed>(`/api/channels/slug/${TRANSIT_SLUG}/feed?offset=${next.current}&limit=${PAGE}`);
      next.current = d.nextOffset;
      const fresh = (d.items ?? []).filter((i) => i.hls_url || i.youtube_video_id);
      setItems((prev) => {
        const seen = new Set(prev.map((i) => i.id));
        return [...prev, ...fresh.filter((i) => !seen.has(i.id))];
      });
      return fresh;
    } catch {
      next.current = null;
      return [];
    } finally {
      busy.current = false;
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void loadMore();
  }, [loadMore]);

  // Opened from a Home tile: jump to that video once it has loaded.
  const jumped = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!start || jumped.current === start || !height) return;
    const at = items.findIndex((i) => i.id === start);
    if (at >= 0) {
      jumped.current = start;
      setActive(at);
      requestAnimationFrame(() => list.current?.scrollToIndex({ index: at, animated: false }));
    } else if (next.current !== null && items.length < 60) {
      void loadMore();
    }
  }, [start, items, height, loadMore]);

  // Stop playing when another tab is open.
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, [])
  );

  const onViewable = useRef(({ viewableItems }: { viewableItems: ListViewToken[] }) => {
    const v = viewableItems[0];
    if (v?.index != null) {
      setActive(v.index);
      setPaused(false);
    }
  }).current;

  const goNext = () => {
    if (active + 1 < items.length) list.current?.scrollToIndex({ index: active + 1, animated: true });
  };

  if (!loaded) return <Loading />;
  if (!items.length) return <Message title="Transit TV" body="Nothing in the feed yet. Check back soon." />;

  return (
    <View style={styles.root} onLayout={(e) => setHeight(e.nativeEvent.layout.height)}>
      {height > 0 && (
        <FlatList
          ref={list}
          data={items}
          keyExtractor={(i) => i.id}
          pagingEnabled
          showsVerticalScrollIndicator={false}
          decelerationRate="fast"
          snapToInterval={height}
          getItemLayout={(_, index) => ({ length: height, offset: height * index, index })}
          onViewableItemsChanged={onViewable}
          viewabilityConfig={{ itemVisiblePercentThreshold: 60 }}
          onEndReachedThreshold={2}
          onEndReached={() => void loadMore()}
          windowSize={3}
          renderItem={({ item, index }) => {
            const playing = index === active && focused;
            const label = item.show_title
              ? [item.show_title, episodeLabel(item.season_number, item.episode_number)].filter(Boolean).join(" · ")
              : item.from_channel_name;
            return (
              <View style={{ height, backgroundColor: "#000" }}>
                {playing && item.hls_url ? (
                  <HlsPlayer
                    url={item.hls_url}
                    title={item.title}
                    image={item.thumbnail_url}
                    autoPlay={!paused}
                    nativeControls={false}
                    showCast={false}
                    contentFit={item.is_vertical ? "cover" : "contain"}
                    onEnd={goNext}
                    style={StyleSheet.absoluteFill}
                  />
                ) : playing && item.youtube_video_id ? (
                  <YouTubePlayer videoId={item.youtube_video_id} onEnd={goNext} style={StyleSheet.absoluteFill} />
                ) : (
                  <Image source={item.thumbnail_url} style={StyleSheet.absoluteFill} contentFit="cover" />
                )}
                {/* Tap to pause (our own player only; YouTube has its own). */}
                {item.hls_url ? (
                  <Pressable style={StyleSheet.absoluteFill} onPress={() => setPaused((p) => !p)}>
                    {paused && playing ? (
                      <View style={styles.pause}>
                        <Ionicons name="play" size={64} color="rgba(255,255,255,0.85)" />
                      </View>
                    ) : null}
                  </Pressable>
                ) : null}
                <View style={styles.info} pointerEvents="box-none">
                  <View style={styles.scrim} pointerEvents="none">
                    <Scrim />
                  </View>
                  <Kicker color={C.accent}>TRANSIT TV</Kicker>
                  <Text style={styles.title} numberOfLines={2}>
                    {item.title}
                  </Text>
                  {label ? <Text style={styles.label}>{label}</Text> : null}
                  {item.show_slug ? (
                    <Pressable onPress={() => router.push(`/show/${item.show_slug}`)} hitSlop={8}>
                      <Text style={styles.link}>All episodes ›</Text>
                    </Pressable>
                  ) : null}
                </View>
              </View>
            );
          }}
        />
      )}
      <View style={[styles.top, { paddingTop: insets.top + 6 }]} pointerEvents="none">
        <Text style={styles.brand}>Transit TV</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#000" },
  top: { position: "absolute", left: 0, right: 0, alignItems: "center" },
  brand: { color: "#fff", fontSize: 16, fontWeight: "800", textShadowColor: "#000", textShadowRadius: 6 },
  info: { position: "absolute", left: 0, right: 0, bottom: 0, padding: PAD, paddingTop: 60 },
  scrim: { position: "absolute", left: 0, right: 0, top: 0, bottom: 0 },
  title: { color: "#fff", fontSize: 18, fontWeight: "800", marginTop: 4 },
  label: { color: C.muted, fontSize: 14, marginTop: 4 },
  link: { color: C.cyan, fontSize: 14, fontWeight: "700", marginTop: 8 },
  pause: { flex: 1, alignItems: "center", justifyContent: "center" },
});
