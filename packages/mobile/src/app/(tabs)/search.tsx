import React, { useEffect, useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { router } from "expo-router";
import { Image } from "expo-image";
import { api } from "@/lib/api";
import { C, PAD } from "@/lib/theme";
import { TRANSIT_SLUG } from "@/lib/config";
import { formatDuration, type Channel, type VideoSummary } from "@/lib/types";

interface Results {
  q: string;
  channels: Channel[];
  items: VideoSummary[];
}

type Row = { kind: "channel"; c: Channel } | { kind: "video"; v: VideoSummary };

/** One search across channels and titles. */
export default function Search() {
  const [q, setQ] = useState("");
  const [res, setRes] = useState<Results | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) {
      setRes(null);
      return;
    }
    let cancelled = false;
    setBusy(true);
    const t = setTimeout(() => {
      api
        .get<Results>(`/api/browse/search?q=${encodeURIComponent(term)}`)
        .then((d) => !cancelled && setRes(d))
        .catch(() => undefined)
        .finally(() => !cancelled && setBusy(false));
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [q]);

  const rows: Row[] = res
    ? [...res.channels.filter((c) => !c.is_feed).map((c) => ({ kind: "channel" as const, c })), ...res.items.filter((v) => v.channel_slug !== TRANSIT_SLUG).map((v) => ({ kind: "video" as const, v }))]
    : [];

  return (
    <View style={styles.root}>
      <TextInput
        value={q}
        onChangeText={setQ}
        placeholder="Search channels, shows and videos"
        placeholderTextColor={C.faint}
        style={styles.input}
        autoCorrect={false}
        returnKeyType="search"
        clearButtonMode="while-editing"
      />
      <FlatList
        data={rows}
        keyboardShouldPersistTaps="handled"
        keyExtractor={(r) => (r.kind === "channel" ? `c${r.c.id}` : `v${r.v.id}`)}
        contentContainerStyle={{ paddingHorizontal: PAD, paddingBottom: 24, gap: 10 }}
        ListEmptyComponent={
          <Text style={styles.empty}>
            {q.trim().length < 2 ? "Type at least two letters." : busy ? "Searching…" : `Nothing found for “${q.trim()}”.`}
          </Text>
        }
        renderItem={({ item: r }) =>
          r.kind === "channel" ? (
            <Pressable style={styles.row} onPress={() => router.push(`/channel/${r.c.slug}`)}>
              <Image source={r.c.thumbnail_url} style={[styles.thumb, styles.square]} contentFit="cover" />
              <View style={{ flex: 1 }}>
                <Text style={styles.title}>{r.c.name}</Text>
                <Text style={styles.sub}>Channel{r.c.genre ? ` · ${r.c.genre}` : ""}</Text>
              </View>
            </Pressable>
          ) : (
            <Pressable style={styles.row} onPress={() => router.push(`/watch/${r.v.id}`)}>
              <Image source={r.v.thumbnail_url} style={styles.thumb} contentFit="cover" />
              <View style={{ flex: 1 }}>
                <Text style={styles.title} numberOfLines={2}>
                  {r.v.title}
                </Text>
                <Text style={styles.sub} numberOfLines={1}>
                  {[r.v.channel_name ?? r.v.creator_name, formatDuration(r.v.duration_seconds)].filter(Boolean).join(" · ")}
                </Text>
              </View>
            </Pressable>
          )
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  input: { margin: PAD, backgroundColor: C.surface2, color: C.text, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16 },
  row: { flexDirection: "row", gap: 12, alignItems: "center" },
  thumb: { width: 120, height: 68, borderRadius: 6, backgroundColor: C.surface3 },
  square: { width: 68 },
  title: { color: C.text, fontSize: 15, fontWeight: "700" },
  sub: { color: C.muted, fontSize: 13, marginTop: 2 },
  empty: { color: C.muted, textAlign: "center", marginTop: 40 },
});
