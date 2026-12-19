import React, { useCallback, useEffect, useRef, useState } from "react";
import { FlatList, Pressable, ScrollView, Share, StyleSheet, Text, View } from "react-native";
import { Stack, router, useLocalSearchParams } from "expo-router";
import { Image } from "expo-image";
import * as WebBrowser from "expo-web-browser";
import Ionicons from "@expo/vector-icons/Ionicons";
import { HlsPlayer } from "@/components/HlsPlayer";
import { Preroll } from "@/components/Preroll";
import { YouTubePlayer } from "@/components/YouTubePlayer";
import { Kicker, Loading, Message } from "@/components/ui";
import { api } from "@/lib/api";
import { SITE_URL } from "@/lib/config";
import { C, PAD } from "@/lib/theme";
import { episodeLabel, formatDuration, money, type Product, type VideoDetail } from "@/lib/types";
import { useLibrary } from "@/store/library";
import { MomentCard } from "@/components/MomentCard";
import { ProductSheet } from "@/components/ProductSheet";
import { momentKey, useCardView, useVideoMoments, type Moment } from "@/lib/productCards";

const SAVE_EVERY = 10;

/** One video. `queue`: ids to play next, comma separated (the rest of a season). */
export default function Watch() {
  const { id, queue } = useLocalSearchParams<{ id: string; queue?: string }>();
  const [video, setVideo] = useState<VideoDetail | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [loaded, setLoaded] = useState(false);
  const saveProgress = useLibrary((s) => s.saveProgress);
  const startAt = useRef(useLibrary.getState().positionOf(id)).current;
  const inList = useLibrary((s) => s.myList.some((v) => v.id === id));
  const toggleList = useLibrary((s) => s.toggleList);
  const savedAt = useRef(0);
  // Where the show is, for the product cards that pop up over it.
  const [pos, setPos] = useState(0);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const { active: card } = useVideoMoments(id, pos, dismissed);
  const [sheet, setSheet] = useState<{ productId: string; sponsored: boolean } | null>(null);
  const openSheet = useCallback((m: Moment) => setSheet({ productId: m.productId, sponsored: m.sponsored }), []);
  useCardView(card, { videoId: id, context: "vod" });

  useEffect(() => {
    let cancelled = false;
    Promise.allSettled([
      api.get<{ video: VideoDetail }>(`/api/videos/${id}`),
      api.get<{ products: Product[] }>(`/api/videos/${id}/products`),
    ]).then(([v, p]) => {
      if (cancelled) return;
      if (v.status === "fulfilled") setVideo(v.value.video);
      if (p.status === "fulfilled") setProducts(p.value.products ?? []);
      setLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, [id]);

  const subtitle = video?.episode
    ? [video.episode.showTitle, episodeLabel(video.episode.seasonNumber, video.episode.episodeNumber)].filter(Boolean).join(" · ")
    : video?.youtube_channel_title?.trim() || video?.creator_name || null;

  const onProgress = useCallback(
    (position: number, duration: number) => {
      setPos((p) => (Math.floor(position) === p ? p : Math.floor(position)));
      if (!video || Math.abs(position - savedAt.current) < SAVE_EVERY) return;
      savedAt.current = position;
      saveProgress({ id: video.id, title: video.title, thumbnail_url: video.thumbnail_url, subtitle }, position, duration);
    },
    [video, subtitle, saveProgress]
  );

  const onEnd = useCallback(() => {
    if (video) saveProgress({ id: video.id, title: video.title }, 0, 0);
    const rest = (queue ?? "").split(",").filter(Boolean);
    if (rest.length) router.replace({ pathname: "/watch/[id]", params: { id: rest[0], queue: rest.slice(1).join(",") } });
  }, [video, queue, saveProgress]);

  if (!loaded) return <Loading />;
  if (!video) return <Message title="This video isn’t available" body="It may have been removed." />;

  return (
    <ScrollView style={{ backgroundColor: C.bg }} contentContainerStyle={{ paddingBottom: 40 }}>
      <Stack.Screen options={{ title: "" }} />
      <View>
      {/* On demand, YouTube titles play from YouTube (views count there); channels air the file. */}
      {video.youtube_video_id ? (
        <YouTubePlayer videoId={video.youtube_video_id} startAt={startAt} onProgress={onProgress} onEnd={onEnd} style={styles.player} />
      ) : video.hls_url ? (
        <Preroll
          videoId={video.id}
          startAt={startAt}
          onProgress={onProgress}
          style={styles.player}
          render={({ startAt: at, onProgress: progress }) => (
            <HlsPlayer key={`show:${at}`} url={video.hls_url!} title={video.title} image={video.thumbnail_url} startAt={at} onProgress={progress} onEnd={onEnd} style={styles.player} watch={{ kind: "vod", videoId: video.id }} />
          )}
        />
      ) : (
        <View style={[styles.player, styles.center]}>
          {video.thumbnail_url ? <Image source={video.thumbnail_url} style={StyleSheet.absoluteFill} contentFit="cover" /> : null}
          <Text style={styles.muted}>Still processing — check back soon.</Text>
        </View>
      )}
      {card ? <MomentCard card={card} onOpen={openSheet} onClose={() => setDismissed(momentKey(card))} /> : null}
      </View>

      <View style={styles.body}>
        {video.episode ? (
          <Pressable onPress={() => router.push(`/show/${video.episode!.showSlug}`)}>
            <Kicker>{video.episode.showTitle.toUpperCase()} ›</Kicker>
          </Pressable>
        ) : null}
        <Text style={styles.title}>{video.title}</Text>
        <Text style={styles.meta}>{[subtitle, formatDuration(video.duration_seconds)].filter(Boolean).join(" · ")}</Text>

        <View style={styles.actions}>
          <Action
            icon={inList ? "checkmark-circle" : "add-circle-outline"}
            label={inList ? "In My List" : "My List"}
            onPress={() => toggleList({ id: video.id, title: video.title, thumbnail_url: video.thumbnail_url, duration_seconds: video.duration_seconds, subtitle })}
          />
          <Action icon="share-outline" label="Share" onPress={() => void Share.share({ message: `${video.title} on Influence TV ${SITE_URL}/watch/${video.id}` })} />
          {queue ? <Action icon="play-skip-forward-outline" label="Next" onPress={onEnd} /> : null}
        </View>

        {products.length ? (
          <View style={{ marginTop: 20 }}>
            <Kicker color={C.accent}>SHOP THIS VIDEO</Kicker>
            <FlatList
              horizontal
              data={products}
              keyExtractor={(p) => p.product_id}
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 12, paddingTop: 10 }}
              renderItem={({ item: p }) => (
                <Pressable style={styles.product} onPress={() => setSheet({ productId: p.product_id, sponsored: false })}>
                  <Image source={p.thumbnail_url} style={styles.productImg} contentFit="cover" />
                  <Text style={styles.productTitle} numberOfLines={2}>
                    {p.title}
                  </Text>
                  <Text style={styles.price}>{money(p.base_price_cents)} · Buy ›</Text>
                </Pressable>
              )}
            />
          </View>
        ) : null}

        {video.description ? <Text style={styles.desc}>{video.description}</Text> : null}
      </View>
      <ProductSheet productId={sheet?.productId ?? null} videoId={video.id} sponsored={sheet?.sponsored} onClose={() => setSheet(null)} />
    </ScrollView>
  );
}

function Action({ icon, label, onPress }: { icon: React.ComponentProps<typeof Ionicons>["name"]; label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={styles.action} hitSlop={6} accessibilityRole="button" accessibilityLabel={label}>
      <Ionicons name={icon} size={24} color={C.text} />
      <Text style={styles.actionText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  player: { width: "100%", aspectRatio: 16 / 9, backgroundColor: "#000" },
  center: { alignItems: "center", justifyContent: "center" },
  muted: { color: C.muted, backgroundColor: C.scrim, padding: 8, borderRadius: 6 },
  body: { padding: PAD },
  title: { color: C.text, fontSize: 20, fontWeight: "800", marginTop: 4 },
  meta: { color: C.muted, fontSize: 13, marginTop: 6 },
  actions: { flexDirection: "row", gap: 28, marginTop: 16 },
  action: { alignItems: "center", gap: 4 },
  actionText: { color: C.muted, fontSize: 12 },
  desc: { color: C.muted, fontSize: 15, lineHeight: 21, marginTop: 20 },
  product: { width: 140 },
  productImg: { width: 140, height: 140, borderRadius: 8, backgroundColor: C.surface3 },
  productTitle: { color: C.text, fontSize: 13, fontWeight: "600", marginTop: 6 },
  price: { color: C.cyan, fontSize: 13, fontWeight: "700", marginTop: 2 },
});
