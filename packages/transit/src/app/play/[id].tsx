import React, { useCallback, useEffect, useRef, useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, View, type ListViewToken } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { Image } from "expo-image";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Paywall } from "@/components/Paywall";
import { VideoPlayer } from "@/components/VideoPlayer";
import { Button, Loading, Message, Scrim, text } from "@/components/ui";
import { api } from "@/lib/api";
import { C, F, PAD } from "@/lib/theme";
import type { Episode, EpisodePage, ShowPage } from "@/lib/types";
import { useProgress } from "@/store/progress";

/**
 * The binge player: a show's episodes one per screen, starting at the one
 * tapped. Each rolls into the next; a locked one asks to be unlocked.
 */
export default function Play() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const saveProgress = useProgress((s) => s.save);
  const [show, setShow] = useState<ShowPage["show"] | null>(null);
  const [episodes, setEpisodes] = useState<Episode[] | null>(null);
  const [error, setError] = useState(false);
  const [height, setHeight] = useState(0);
  const [active, setActive] = useState(0);
  const [paused, setPaused] = useState(false);
  const [paywall, setPaywall] = useState<Episode | null>(null);
  const list = useRef<FlatList<Episode>>(null);
  const startedAt = useRef<number | null>(null);

  const loadShow = useCallback(async (slug: string) => {
    const page = await api.get<ShowPage>(`/api/transit/shows/${slug}`);
    setShow(page.show);
    setEpisodes(page.episodes);
    return page.episodes;
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const d = await api.get<EpisodePage>(`/api/transit/episodes/${id}`);
        if (d.episode.show_slug) {
          const eps = await loadShow(d.episode.show_slug);
          startedAt.current = Math.max(0, eps.findIndex((e) => e.id === id));
        } else {
          setEpisodes([d.episode]);
          startedAt.current = 0;
        }
        setActive(startedAt.current);
      } catch {
        setError(true);
      }
    })();
  }, [id, loadShow]);

  // Jump to the tapped episode once the list has a size.
  const jumped = useRef(false);
  useEffect(() => {
    if (jumped.current || !height || !episodes || startedAt.current === null) return;
    jumped.current = true;
    const at = startedAt.current;
    if (at > 0) requestAnimationFrame(() => list.current?.scrollToIndex({ index: at, animated: false }));
  }, [height, episodes]);

  // The episode on screen: remember it, or ask to unlock it.
  useEffect(() => {
    const e = episodes?.[active];
    if (!e) return;
    if (e.locked) {
      setPaywall(e);
      return;
    }
    // Counts toward Trending.
    void api.post("/api/transit/views", { videoId: e.id }).catch(() => undefined);
    if (show && e.episode_index) {
      saveProgress({
        showSlug: show.slug,
        showTitle: show.title,
        image: show.image_url,
        episodeId: e.id,
        episodeIndex: e.episode_index,
        episodeCount: episodes.length,
      });
    }
  }, [active, episodes, show, saveProgress]);

  const onViewable = useRef(({ viewableItems }: { viewableItems: ListViewToken[] }) => {
    const v = viewableItems[0];
    if (v?.index != null) {
      setActive(v.index);
      setPaused(false);
    }
  }).current;

  const goNext = () => {
    if (episodes && active + 1 < episodes.length) list.current?.scrollToIndex({ index: active + 1, animated: true });
  };

  if (error) return <Message title="Episode not found" body="It may have been moved." action={<Button kind="quiet" label="Go back" onPress={() => router.back()} />} />;
  if (!episodes) return <Loading />;

  return (
    <View style={styles.root} onLayout={(e) => setHeight(e.nativeEvent.layout.height)}>
      {height > 0 && (
        <FlatList
          ref={list}
          data={episodes}
          keyExtractor={(e) => e.id}
          pagingEnabled
          showsVerticalScrollIndicator={false}
          decelerationRate="fast"
          snapToInterval={height}
          getItemLayout={(_, index) => ({ length: height, offset: height * index, index })}
          onViewableItemsChanged={onViewable}
          viewabilityConfig={{ itemVisiblePercentThreshold: 60 }}
          onScrollToIndexFailed={({ index }) => setTimeout(() => list.current?.scrollToIndex({ index, animated: false }), 50)}
          windowSize={3}
          renderItem={({ item, index }) => {
            const near = Math.abs(index - active) <= 1;
            return (
              <View style={{ height, backgroundColor: "#000" }}>
                {!item.locked && item.hls_url && near ? (
                  <VideoPlayer
                    url={item.hls_url}
                    title={item.title ?? show?.title ?? "Transit TV"}
                    image={item.thumbnail_url}
                    playing={index === active && !paused && !paywall}
                    contentFit={item.is_vertical === false ? "contain" : "cover"}
                    onEnd={goNext}
                    style={StyleSheet.absoluteFill}
                  />
                ) : (
                  <Image source={item.thumbnail_url ?? show?.image_url} style={StyleSheet.absoluteFill} contentFit="cover" blurRadius={item.locked ? 24 : 0} />
                )}
                {item.locked ? (
                  <View style={styles.lockedBox}>
                    <Ionicons name="lock-closed" size={36} color={C.ink} />
                    <Text style={[text.title, { marginTop: 10 }]}>Episode {item.episode_index}</Text>
                    <Text style={[text.muted, { marginTop: 4 }]}>{item.coin_price} coins (earn them free with short ads), or free with the Transit Pass</Text>
                    <Button label="Unlock" icon="lock-open" onPress={() => setPaywall(item)} style={{ marginTop: 16, alignSelf: "stretch" }} />
                  </View>
                ) : (
                  <Pressable style={StyleSheet.absoluteFill} onPress={() => setPaused((p) => !p)} accessibilityLabel={paused ? "Play" : "Pause"}>
                    {paused && index === active ? (
                      <View style={styles.center}>
                        <Ionicons name="play" size={64} color="rgba(244,241,234,0.85)" />
                      </View>
                    ) : null}
                  </Pressable>
                )}
                <View style={styles.info} pointerEvents="none">
                  <View style={StyleSheet.absoluteFill}>
                    <Scrim />
                  </View>
                  <Text style={text.heading} numberOfLines={1}>
                    {show?.title ?? item.title}
                  </Text>
                  <Text style={styles.ep} numberOfLines={2}>
                    {[item.episode_index && episodes.length > 1 ? `Episode ${item.episode_index} of ${episodes.length}` : null, item.title]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                </View>
              </View>
            );
          }}
        />
      )}
      <Pressable onPress={() => router.back()} style={[styles.back, { top: insets.top + 8 }]} accessibilityRole="button" accessibilityLabel="Back">
        <Ionicons name="chevron-down" size={26} color={C.ink} />
      </Pressable>
      {paywall ? (
        <Paywall
          visible
          videoId={paywall.id}
          episodeIndex={paywall.episode_index}
          showTitle={show?.title ?? null}
          price={paywall.coin_price ?? show?.coin_price ?? 0}
          onClose={() => setPaywall(null)}
          onUnlocked={() => {
            setPaywall(null);
            if (show) void loadShow(show.slug);
          }}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#000" },
  back: { position: "absolute", left: PAD, width: 40, height: 40, borderRadius: 20, backgroundColor: C.scrim, alignItems: "center", justifyContent: "center" },
  info: { position: "absolute", left: 0, right: 0, bottom: 0, paddingHorizontal: PAD, paddingTop: 60, paddingBottom: PAD + 12, gap: 4 },
  ep: { fontFamily: F.medium, fontSize: 14, color: C.ink, opacity: 0.9 },
  lockedBox: { position: "absolute", left: PAD * 2, right: PAD * 2, top: "30%", alignItems: "center", backgroundColor: C.scrim, borderRadius: 20, padding: PAD * 1.5 },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
});
