import React, { useCallback, useEffect, useRef, useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, View, type ListViewToken } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { Image } from "expo-image";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { VideoPlayer } from "@/components/VideoPlayer";
import { Button, CoinCount, Loading, Message, Scrim, Tag, text } from "@/components/ui";
import { api } from "@/lib/api";
import { C, F, PAD } from "@/lib/theme";
import { minutes, type FeedItem } from "@/lib/types";
import { useWallet } from "@/store/wallet";

// A new shuffle each time the app opens; the same one while scrolling.
const FEED_SEED = Math.random().toString(36).slice(2, 12);

interface Feed {
  items: FeedItem[];
  nextOffset: number | null;
}

/**
 * For You: the first episode of every show (the hook) and the free episodes,
 * one per screen. Swipe up for the next; "Watch the series" plays on.
 */
export default function ForYou() {
  const insets = useSafeAreaInsets();
  const wallet = useWallet((s) => s.wallet);
  const [items, setItems] = useState<FeedItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [height, setHeight] = useState(0);
  const [active, setActive] = useState(0);
  const [paused, setPaused] = useState(false);
  const [focused, setFocused] = useState(true);
  const next = useRef<number | null>(0);
  const busy = useRef(false);
  const list = useRef<FlatList<FeedItem>>(null);

  const loadMore = useCallback(async () => {
    if (busy.current || next.current === null) return;
    busy.current = true;
    try {
      const d = await api.get<Feed>(`/api/transit/feed?offset=${next.current}&limit=10&seed=${FEED_SEED}`);
      next.current = d.nextOffset;
      setItems((prev) => {
        const seen = new Set(prev.map((i) => i.id));
        return [...prev, ...d.items.filter((i) => i.hls_url && !seen.has(i.id))];
      });
    } catch {
      next.current = null;
    } finally {
      busy.current = false;
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void loadMore();
  }, [loadMore]);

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
  if (!items.length) return <Message title="Transit TV" body="New shows are on the way. Check back soon." />;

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
            const playing = index === active && focused && !paused;
            const near = Math.abs(index - active) <= 1 && focused;
            return (
              <View style={{ height, backgroundColor: "#000" }}>
                {near && item.hls_url ? (
                  <VideoPlayer
                    url={item.hls_url}
                    title={item.title ?? item.show_title}
                    image={item.thumbnail_url}
                    playing={playing}
                    contentFit={item.is_vertical === false ? "contain" : "cover"}
                    onEnd={goNext}
                    style={StyleSheet.absoluteFill}
                  />
                ) : (
                  <Image source={item.thumbnail_url} style={StyleSheet.absoluteFill} contentFit="cover" />
                )}
                <Pressable style={StyleSheet.absoluteFill} onPress={() => setPaused((p) => !p)} accessibilityLabel={paused ? "Play" : "Pause"}>
                  {paused && index === active ? (
                    <View style={styles.pause}>
                      <Ionicons name="play" size={64} color="rgba(244,241,234,0.85)" />
                    </View>
                  ) : null}
                </Pressable>
                <View style={[styles.info, { paddingBottom: PAD + 8 }]} pointerEvents="box-none">
                  <View style={StyleSheet.absoluteFill} pointerEvents="none">
                    <Scrim />
                  </View>
                  <Tag category={item.category} />
                  <Text style={styles.show} numberOfLines={1}>
                    {item.show_title}
                  </Text>
                  <Text style={styles.ep} numberOfLines={2}>
                    {["Episode " + (item.episode_index ?? 1), item.title, minutes(item.duration_seconds)].filter(Boolean).join(" · ")}
                  </Text>
                  <View style={styles.actions}>
                    <Button
                      label={item.episode_index && item.episode_index > 1 ? "Keep watching" : "Watch the series"}
                      icon="play"
                      onPress={() => router.push({ pathname: "/play/[id]", params: { id: item.id } })}
                      style={{ flex: 1 }}
                    />
                    <Pressable
                      onPress={() => router.push({ pathname: "/show/[slug]", params: { slug: item.show_slug } })}
                      style={styles.round}
                      accessibilityRole="button"
                      accessibilityLabel="All episodes"
                    >
                      <Ionicons name="list" size={22} color={C.ink} />
                    </Pressable>
                  </View>
                </View>
              </View>
            );
          }}
        />
      )}
      <View style={[styles.top, { paddingTop: insets.top + 8 }]} pointerEvents="box-none">
        <Text style={styles.brand}>Transit TV</Text>
        {wallet ? (
          <Pressable onPress={() => router.push("/wallet")} accessibilityLabel={`${wallet.coins} coins`}>
            <CoinCount coins={wallet.coins} />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#000" },
  top: { position: "absolute", left: 0, right: 0, paddingHorizontal: PAD, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  brand: { fontFamily: F.display, fontSize: 18, color: C.ink, textShadowColor: "#000", textShadowRadius: 6 },
  info: { position: "absolute", left: 0, right: 0, bottom: 0, paddingHorizontal: PAD, paddingTop: 80, gap: 6 },
  show: { ...text.title, marginTop: 4 },
  ep: { fontFamily: F.medium, fontSize: 14, lineHeight: 20, color: C.ink, opacity: 0.9 },
  actions: { flexDirection: "row", gap: 10, marginTop: 10, alignItems: "center" },
  round: { width: 48, height: 48, borderRadius: 24, backgroundColor: C.scrim, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: C.line },
  pause: { flex: 1, alignItems: "center", justifyContent: "center" },
});
