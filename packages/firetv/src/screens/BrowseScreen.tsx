import React, { useCallback, useEffect, useRef, useState } from "react";
import { FlatList, StyleSheet, Text, View } from "react-native";
import type { StackScreenProps } from "@react-navigation/stack";
import type { RootStackParamList } from "../navigation/RootNavigator";
import { Button } from "../components/Button";
import { MediaCard } from "../components/MediaCard";
import { api } from "../lib/api";
import { COLORS, SAFE } from "../lib/constants";
import { formatDuration, type VideoSummary } from "../lib/types";

type Props = StackScreenProps<RootStackParamList, "Browse">;

const SORTS = [
  { key: "new", label: "New" },
  { key: "trending", label: "Trending" },
  { key: "popular", label: "Most Watched" },
] as const;
type SortKey = (typeof SORTS)[number]["key"];

const PAGE_SIZE = 24;
const COLUMNS = 4;

export function BrowseScreen({ navigation }: Props) {
  const [sort, setSort] = useState<SortKey>("new");
  const [videos, setVideos] = useState<VideoSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const page = useRef(1);
  const done = useRef(false);
  const busy = useRef(false);
  // Ignore responses from a sort the viewer has already switched away from.
  const generation = useRef(0);

  const loadPage = useCallback(async (sortKey: SortKey, pageNo: number, gen: number) => {
    busy.current = true;
    try {
      const d = await api.get<{ items: VideoSummary[] }>(
        `/api/browse?sort=${sortKey}&page=${pageNo}&limit=${PAGE_SIZE}&playable=native`
      );
      if (gen !== generation.current) return;
      const items = d.items ?? [];
      done.current = items.length < PAGE_SIZE;
      page.current = pageNo;
      setVideos((prev) => {
        if (pageNo === 1) return items;
        const seen = new Set(prev.map((v) => v.id));
        return [...prev, ...items.filter((v) => !seen.has(v.id))];
      });
    } catch {
      if (gen === generation.current) done.current = true;
    } finally {
      if (gen === generation.current) {
        busy.current = false;
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const gen = ++generation.current;
    done.current = false;
    setLoading(true);
    setVideos([]);
    void loadPage(sort, 1, gen);
  }, [sort, loadPage]);

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>On Demand</Text>
        <View style={styles.sorts}>
          {SORTS.map((s) => (
            <Button
              key={s.key}
              label={s.label}
              primary={s.key === sort}
              hasTVPreferredFocus={s.key === "new"}
              onSelect={() => setSort(s.key)}
            />
          ))}
        </View>
      </View>
      <FlatList
        data={videos}
        keyExtractor={(v) => v.id}
        numColumns={COLUMNS}
        columnWrapperStyle={styles.gridRow}
        contentContainerStyle={styles.grid}
        onEndReachedThreshold={0.6}
        onEndReached={() => {
          if (!busy.current && !done.current) {
            void loadPage(sort, page.current + 1, generation.current);
          }
        }}
        ListEmptyComponent={
          <Text style={styles.empty}>{loading ? "Loading\u2026" : "Nothing to watch here yet."}</Text>
        }
        renderItem={({ item }) => (
          <MediaCard
            title={item.title}
            subtitle={item.creator_name ?? "Influence TV"}
            imageUrl={item.thumbnail_url}
            badge={item.is_premium ? "premium" : null}
            corner={formatDuration(item.duration_seconds)}
            width={424}
            height={238}
            onSelect={() => navigation.navigate("VODPlayer", { videoId: item.id })}
          />
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.black, paddingTop: SAFE.y },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: SAFE.x,
    marginBottom: 12,
  },
  title: { color: COLORS.white, fontSize: 40, fontWeight: "800" },
  sorts: { flexDirection: "row", gap: 12 },
  grid: { paddingHorizontal: SAFE.x, paddingBottom: SAFE.y, paddingTop: 12, gap: 24 },
  gridRow: { gap: 24 },
  empty: { color: COLORS.textMuted, fontSize: 22 },
});
