import React, { useCallback, useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { Image } from "expo-image";
import { Loading } from "@/components/ui";
import { api } from "@/lib/api";
import { C, PAD } from "@/lib/theme";
import type { Channel } from "@/lib/types";

interface GuideItem {
  id: string;
  title: string;
  start_time: string;
  end_time: string;
}
interface GuideChannel {
  id: string;
  slug: string;
  items?: GuideItem[];
}

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** Every channel with what's on now and next. */
export default function Live() {
  const [channels, setChannels] = useState<Channel[] | null>(null);
  const [guide, setGuide] = useState<Record<string, GuideItem[]>>({});
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    const [ch, g] = await Promise.allSettled([
      api.get<{ channels: Channel[] }>("/api/channels"),
      api.get<{ channels: GuideChannel[] }>("/api/channels/guide"),
    ]);
    if (ch.status === "fulfilled") setChannels((ch.value.channels ?? []).filter((c) => !c.is_feed));
    else setChannels((c) => c ?? []);
    if (g.status === "fulfilled") {
      setGuide(Object.fromEntries((g.value.channels ?? []).map((c) => [c.id, c.items ?? []])));
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  if (!channels) return <Loading />;

  return (
    <FlatList
      data={channels}
      keyExtractor={(c) => c.id}
      style={{ backgroundColor: C.bg }}
      contentContainerStyle={{ padding: PAD, gap: 12 }}
      refreshControl={
        <RefreshControl
          tintColor={C.accent}
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            await load();
            setRefreshing(false);
          }}
        />
      }
      ListEmptyComponent={<Text style={styles.empty}>No channels yet.</Text>}
      renderItem={({ item: c }) => {
        const nowMs = Date.now();
        const items = guide[c.id] ?? [];
        const on = items.find((i) => +new Date(i.start_time) <= nowMs && +new Date(i.end_time) > nowMs);
        const next = items.find((i) => +new Date(i.start_time) > nowMs);
        // On-demand channels have no live stream; only aired channels are "live".
        const live = c.status === "active" && c.mode !== "on_demand";
        return (
          <Pressable style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]} onPress={() => router.push(c.mode === "on_demand" ? `/channel/${c.slug}` : `/live/${c.slug}`)}>
            <Image source={c.thumbnail_url} style={styles.art} contentFit="cover" />
            <View style={{ flex: 1 }}>
              <View style={styles.head}>
                {c.number ? <Text style={styles.num}>{c.number}</Text> : null}
                <Text style={styles.name} numberOfLines={1}>
                  {c.name}
                </Text>
                {live ? <Text style={styles.live}>● LIVE</Text> : null}
              </View>
              <Text style={styles.now} numberOfLines={1}>
                {on ? on.title : c.current_show ?? (c.mode === "on_demand" ? "On demand" : live ? "On air" : "Off air")}
              </Text>
              {next ? (
                <Text style={styles.next} numberOfLines={1}>
                  Next {time(next.start_time)} · {next.title}
                </Text>
              ) : null}
            </View>
          </Pressable>
        );
      }}
    />
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", gap: 12, backgroundColor: C.surface, borderRadius: 10, padding: 10, alignItems: "center" },
  art: { width: 64, height: 64, borderRadius: 8, backgroundColor: C.surface3 },
  head: { flexDirection: "row", alignItems: "center", gap: 6 },
  num: { color: C.faint, fontSize: 13, fontWeight: "700" },
  name: { color: C.text, fontSize: 16, fontWeight: "800", flexShrink: 1 },
  live: { color: C.live, fontSize: 11, fontWeight: "800" },
  now: { color: C.text, fontSize: 14, marginTop: 4 },
  next: { color: C.muted, fontSize: 12, marginTop: 2 },
  empty: { color: C.muted, textAlign: "center", marginTop: 40 },
});
