import React, { useCallback, useEffect, useRef, useState } from "react";
import { FlatList, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { Stack, router, useLocalSearchParams } from "expo-router";
import { Image } from "expo-image";
import { Button, Card, Loading, Message, Rail } from "@/components/ui";
import { api } from "@/lib/api";
import { openTransitTV } from "@/lib/transit";
import { C, PAD } from "@/lib/theme";
import { formatDuration, type Channel, type ShowSummary, type VideoSummary } from "@/lib/types";

const PAGE = 24;

/** A channel's on-demand library: its shows, then all its videos. */
export default function ChannelPage() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const { width } = useWindowDimensions();
  const [channel, setChannel] = useState<Channel | null>(null);
  const [shows, setShows] = useState<ShowSummary[]>([]);
  const [videos, setVideos] = useState<VideoSummary[]>([]);
  const [loaded, setLoaded] = useState(false);
  const page = useRef(1);
  const done = useRef(false);
  const busy = useRef(false);

  const more = useCallback(async () => {
    if (busy.current || done.current) return;
    busy.current = true;
    try {
      const d = await api.get<{ items: VideoSummary[] }>(`/api/browse?channel=${encodeURIComponent(slug)}&sort=new&page=${page.current}&limit=${PAGE}`);
      const items = d.items ?? [];
      done.current = items.length < PAGE;
      page.current += 1;
      setVideos((prev) => {
        const seen = new Set(prev.map((v) => v.id));
        return [...prev, ...items.filter((v) => !seen.has(v.id))];
      });
    } catch {
      done.current = true;
    } finally {
      busy.current = false;
    }
  }, [slug]);

  useEffect(() => {
    let cancelled = false;
    Promise.allSettled([
      api.get<{ channel: Channel }>(`/api/channels/slug/${encodeURIComponent(slug)}`),
      api.get<ShowSummary[]>(`/api/shows?channel=${encodeURIComponent(slug)}`),
      more(),
    ]).then(([c, s]) => {
      if (cancelled) return;
      if (c.status === "fulfilled") {
        if (c.value.channel?.is_feed) {
          openTransitTV();
          router.back();
          return;
        }
        setChannel(c.value.channel);
      }
      if (s.status === "fulfilled") setShows(s.value ?? []);
      setLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, [slug, more]);

  if (!loaded) return <Loading />;
  if (!channel) return <Message title="Channel not found" />;
  const col = (width - PAD * 2 - 12) / 2;
  const airs = channel.mode !== "on_demand" && (channel.hls_output_url || channel.status === "active");

  return (
    <FlatList
      style={{ backgroundColor: C.bg }}
      data={videos}
      keyExtractor={(v) => v.id}
      numColumns={2}
      columnWrapperStyle={{ gap: 12, paddingHorizontal: PAD }}
      contentContainerStyle={{ gap: 16, paddingBottom: 40 }}
      onEndReachedThreshold={0.5}
      onEndReached={() => void more()}
      ListHeaderComponent={
        <View>
          <Stack.Screen options={{ title: channel.name }} />
          <View style={styles.head}>
            <Image source={channel.thumbnail_url} style={styles.art} contentFit="cover" />
            <View style={{ flex: 1 }}>
              <Text style={styles.name}>{channel.name}</Text>
              {channel.genre ? <Text style={styles.genre}>{channel.genre}</Text> : null}
            </View>
          </View>
          {channel.description ? <Text style={styles.desc}>{channel.description}</Text> : null}
          {airs ? <Button label="Watch live" onPress={() => router.push(`/live/${channel.slug}`)} style={{ marginHorizontal: PAD, marginTop: 12 }} /> : null}
          <Rail
            title="Shows"
            data={shows}
            keyOf={(s) => s.id}
            render={(s) => (
              <Card title={s.title} image={s.image_url} width={110} ratio={2 / 3} onPress={() => router.push(`/show/${s.slug}`)} />
            )}
          />
          {videos.length ? <Text style={styles.section}>All videos</Text> : <Text style={styles.empty}>No videos yet.</Text>}
        </View>
      }
      renderItem={({ item: v }) => (
        <Card
          title={v.title}
          image={v.thumbnail_url}
          corner={formatDuration(v.duration_seconds)}
          width={col}
          onPress={() => router.push(`/watch/${v.id}`)}
        />
      )}
    />
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: "row", gap: 14, alignItems: "center", padding: PAD },
  art: { width: 72, height: 72, borderRadius: 12, backgroundColor: C.surface3 },
  name: { color: C.text, fontSize: 22, fontWeight: "900" },
  genre: { color: C.cyan, fontSize: 13, fontWeight: "700", marginTop: 2 },
  desc: { color: C.muted, fontSize: 15, lineHeight: 21, paddingHorizontal: PAD },
  section: { color: C.text, fontSize: 17, fontWeight: "800", paddingHorizontal: PAD, marginTop: 22, marginBottom: 4 },
  empty: { color: C.muted, paddingHorizontal: PAD, marginTop: 22 },
});
