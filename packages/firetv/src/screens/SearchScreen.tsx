import React, { useEffect, useRef, useState } from "react";
import { FlatList, StyleSheet, Text, TextInput, View } from "react-native";
import type { StackScreenProps } from "@react-navigation/stack";
import type { RootStackParamList } from "../navigation/RootNavigator";
import { MediaCard } from "../components/MediaCard";
import { api } from "../lib/api";
import { COLORS, SAFE } from "../lib/constants";
import { formatDuration, type Channel, type VideoSummary } from "../lib/types";

type Props = StackScreenProps<RootStackParamList, "Search">;

interface Results {
  channels: Channel[];
  items: VideoSummary[];
}

type Row = { kind: "channel"; c: Channel } | { kind: "video"; v: VideoSummary };

const COLUMNS = 4;

/** Search channels and titles. Typing uses the Fire TV keyboard (or voice). */
export function SearchScreen({ navigation }: Props) {
  const [q, setQ] = useState("");
  const [res, setRes] = useState<Results | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<TextInput>(null);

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
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [q]);

  const rows: Row[] = res
    ? [
        ...res.channels.filter((c) => !c.is_feed).map((c) => ({ kind: "channel" as const, c })),
        ...res.items.map((v) => ({ kind: "video" as const, v })),
      ]
    : [];

  const openChannel = (c: Channel) =>
    c.mode === "on_demand"
      ? navigation.navigate("Browse", { channel: c.slug })
      : navigation.navigate("ChannelPlayer", { channelId: c.id, slug: c.slug });

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Search</Text>
      <TextInput
        ref={input}
        value={q}
        onChangeText={setQ}
        placeholder="Channels, shows and videos"
        placeholderTextColor={COLORS.textMuted}
        style={styles.input}
        autoCorrect={false}
        returnKeyType="search"
        hasTVPreferredFocus
      />
      <FlatList
        data={rows}
        keyExtractor={(r) => (r.kind === "channel" ? `c${r.c.id}` : `v${r.v.id}`)}
        numColumns={COLUMNS}
        columnWrapperStyle={styles.gridRow}
        contentContainerStyle={styles.grid}
        ListEmptyComponent={
          <Text style={styles.empty}>
            {q.trim().length < 2
              ? "Select the box above to type, or hold the microphone button to search by voice."
              : busy
                ? "Searching…"
                : `Nothing found for “${q.trim()}”.`}
          </Text>
        }
        renderItem={({ item: r }) =>
          r.kind === "channel" ? (
            <MediaCard
              title={r.c.name}
              subtitle={r.c.genre ?? "Channel"}
              imageUrl={r.c.thumbnail_url}
              width={424}
              height={238}
              onSelect={() => openChannel(r.c)}
            />
          ) : (
            <MediaCard
              title={r.v.title}
              subtitle={r.v.channel_name ?? r.v.creator_name ?? null}
              imageUrl={r.v.thumbnail_url}
              corner={formatDuration(r.v.duration_seconds)}
              width={424}
              height={238}
              onSelect={() => navigation.navigate("VODPlayer", { videoId: r.v.id })}
            />
          )
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.black, paddingTop: SAFE.y },
  title: { color: COLORS.white, fontSize: 40, fontWeight: "800", paddingHorizontal: SAFE.x },
  input: {
    marginHorizontal: SAFE.x,
    marginTop: 16,
    backgroundColor: COLORS.surface2,
    color: COLORS.white,
    fontSize: 28,
    paddingHorizontal: 24,
    paddingVertical: 16,
    borderRadius: 4,
    borderWidth: 2,
    borderColor: COLORS.border,
  },
  grid: { paddingHorizontal: SAFE.x, paddingTop: 24, paddingBottom: SAFE.y, gap: 24 },
  gridRow: { gap: 24 },
  empty: { color: COLORS.textSecondary, fontSize: 24, marginTop: 24 },
});
