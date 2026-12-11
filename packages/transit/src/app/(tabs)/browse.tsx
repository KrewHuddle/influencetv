import React, { useCallback, useEffect, useState } from "react";
import { FlatList, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Loading, Poster, text } from "@/components/ui";
import { api } from "@/lib/api";
import { C, CATEGORY, F, PAD, R, type Category } from "@/lib/theme";
import type { BrowsePage, ShowCard } from "@/lib/types";

interface Tags {
  categories: Array<{ id: Category; name: string }>;
  tags: Array<{ tag: string; shows: number }>;
}

const openShow = (slug: string) => router.push({ pathname: "/show/[slug]", params: { slug } });

/**
 * Browse: search on top (with Most trending when empty), category and tag
 * chips, then a poster grid that loads more as you scroll.
 */
export default function Browse() {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const params = useLocalSearchParams<{ category?: string; tag?: string }>();
  const [chips, setChips] = useState<Tags | null>(null);
  const [category, setCategory] = useState<Category | null>((params.category as Category) ?? null);
  const [tag, setTag] = useState<string | null>(params.tag ?? null);
  const [q, setQ] = useState("");
  const [shows, setShows] = useState<ShowCard[] | null>(null);
  const [trending, setTrending] = useState<ShowCard[]>([]);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);

  useEffect(() => {
    if (params.category) setCategory(params.category as Category);
    if (params.tag) setTag(params.tag);
  }, [params.category, params.tag]);

  useEffect(() => {
    api.get<Tags>("/api/transit/tags").then(setChips).catch(() => undefined);
    api.get<{ trending: ShowCard[] }>("/api/transit/search?q=").then((d) => setTrending(d.trending)).catch(() => undefined);
  }, []);

  const load = useCallback(
    async (p: number) => {
      const qs = new URLSearchParams({ page: String(p) });
      if (category) qs.set("category", category);
      if (tag) qs.set("tag", tag);
      const d = await api.get<BrowsePage>(`/api/transit/browse?${qs}`);
      setShows((prev) => (p === 1 ? d.shows : [...(prev ?? []), ...d.shows]));
      setPage(d.page);
      setPages(d.pages);
    },
    [category, tag]
  );

  // Search as you type, otherwise the grid for the chosen chips.
  useEffect(() => {
    const term = q.trim();
    const t = setTimeout(() => {
      if (term) api.get<{ shows: ShowCard[] }>(`/api/transit/search?q=${encodeURIComponent(term)}`).then((d) => setShows(d.shows)).catch(() => setShows([]));
      else void load(1).catch(() => setShows([]));
    }, term ? 300 : 0);
    return () => clearTimeout(t);
  }, [q, load]);

  const cols = 3;
  const w = Math.floor((width - PAD * 2 - 12 * (cols - 1)) / cols);
  const searching = !!q.trim();

  const Chip = ({ label, on, color, onPress }: { label: string; on: boolean; color?: string; onPress: () => void }) => (
    <Pressable
      onPress={onPress}
      style={[styles.chip, on ? { backgroundColor: color ?? C.amber, borderColor: color ?? C.amber } : color ? { borderColor: color } : null]}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
    >
      <Text style={[styles.chipText, on ? { color: C.onAmber } : color ? { color } : null]}>{label}</Text>
    </Pressable>
  );

  const header = (
    <View style={{ paddingTop: insets.top + 8, gap: 12, paddingBottom: 12 }}>
      <View style={styles.search}>
        <Ionicons name="search" size={18} color={C.muted} />
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder="Search shows"
          placeholderTextColor={C.muted}
          style={styles.input}
          returnKeyType="search"
          autoCorrect={false}
        />
        {q ? (
          <Pressable onPress={() => setQ("")} hitSlop={10} accessibilityLabel="Clear search">
            <Ionicons name="close-circle" size={18} color={C.muted} />
          </Pressable>
        ) : null}
      </View>
      {!searching ? (
        <>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            <Chip label="All" on={!category && !tag} onPress={() => { setCategory(null); setTag(null); }} />
            {(chips?.categories ?? []).map((c) => (
              <Chip key={c.id} label={c.name} color={CATEGORY[c.id].color} on={category === c.id} onPress={() => setCategory(category === c.id ? null : c.id)} />
            ))}
          </ScrollView>
          {chips?.tags.length ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              {chips.tags.map((t) => (
                <Chip key={t.tag} label={t.tag} on={tag?.toLowerCase() === t.tag.toLowerCase()} onPress={() => setTag(tag === t.tag ? null : t.tag)} />
              ))}
            </ScrollView>
          ) : null}
          {!category && !tag && trending.length ? (
            <View style={{ marginTop: 8 }}>
              <Text style={text.overline}>MOST TRENDING</Text>
              {trending.slice(0, 5).map((s, n) => (
                <Pressable key={s.id} onPress={() => openShow(s.slug)} style={styles.rank} accessibilityRole="button" accessibilityLabel={`${n + 1}, ${s.title}`}>
                  <Text style={[styles.rankNum, n < 3 && { color: C.amber }]}>{n + 1}</Text>
                  <Text style={[text.body, { flex: 1 }]} numberOfLines={1}>{s.title}</Text>
                  <Text style={text.caption}>{s.episode_count} ep</Text>
                </Pressable>
              ))}
              <Text style={[text.overline, { marginTop: 16 }]}>ALL SHOWS</Text>
            </View>
          ) : null}
        </>
      ) : (
        <Text style={text.overline}>RESULTS</Text>
      )}
    </View>
  );

  return (
    <FlatList
      style={{ flex: 1, backgroundColor: C.bg }}
      data={shows ?? []}
      numColumns={cols}
      keyExtractor={(s) => s.id}
      ListHeaderComponent={header}
      ListEmptyComponent={shows === null ? <Loading /> : <Text style={[text.muted, { paddingVertical: 24 }]}>{searching ? "Nothing matched. Try a shorter word." : "No shows here yet."}</Text>}
      columnWrapperStyle={{ gap: 12 }}
      contentContainerStyle={{ paddingHorizontal: PAD, paddingBottom: 40, gap: 18 }}
      keyboardShouldPersistTaps="handled"
      onEndReachedThreshold={0.5}
      onEndReached={() => {
        if (!searching && page < pages) void load(page + 1);
      }}
      renderItem={({ item }) => (
        <Poster width={w} title={item.title} image={item.image_url} subtitle={`${item.episode_count} episodes`} onPress={() => openShow(item.slug)} />
      )}
    />
  );
}

const styles = StyleSheet.create({
  search: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: C.raised, borderRadius: R.pill, borderWidth: 1, borderColor: C.line, paddingHorizontal: 14 },
  input: { flex: 1, color: C.ink, fontFamily: F.body, fontSize: 16, paddingVertical: 10 },
  chip: { borderWidth: 1, borderColor: C.line, borderRadius: R.pill, paddingHorizontal: 12, paddingVertical: 6 },
  chipText: { fontFamily: F.strong, fontSize: 13, color: C.muted },
  rank: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: C.line },
  rankNum: { fontFamily: F.display, fontSize: 18, width: 24, color: C.muted },
});
