import React, { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Stack, router, useLocalSearchParams } from "expo-router";
import { Image } from "expo-image";
import { Button, Kicker, Loading, Message, Scrim } from "@/components/ui";
import { api } from "@/lib/api";
import { C, PAD } from "@/lib/theme";
import { formatDuration, type Episode, type ShowDetail } from "@/lib/types";
import { useLibrary } from "@/store/library";

interface Group {
  key: string;
  label: string;
  episodes: Episode[];
}

/** A show: seasons and their episodes. */
export default function Show() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const [show, setShow] = useState<ShowDetail | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [pick, setPick] = useState<string | null>(null);
  const progress = useLibrary((s) => s.progress);

  useEffect(() => {
    let cancelled = false;
    api
      .get<ShowDetail>(`/api/shows/${encodeURIComponent(slug)}`)
      .then((d) => !cancelled && setShow(d))
      .catch(() => undefined)
      .finally(() => !cancelled && setLoaded(true));
    return () => {
      cancelled = true;
    };
  }, [slug]);

  const groups = useMemo<Group[]>(() => {
    if (!show) return [];
    const g: Group[] = show.seasons.map((s) => ({
      key: s.id,
      label: s.title ? `Season ${s.number}: ${s.title}` : `Season ${s.number}`,
      episodes: s.episodes,
    }));
    if (show.episodes.length) g.push({ key: "loose", label: g.length ? "More" : "Episodes", episodes: show.episodes });
    return g.filter((x) => x.episodes.length);
  }, [show]);

  if (!loaded) return <Loading />;
  if (!show) return <Message title="Show not found" />;
  const group = groups.find((g) => g.key === pick) ?? groups[0];
  const art = show.banner_url ?? show.poster_url ?? group?.episodes[0]?.thumbnail_url;

  // Plays an episode, then the rest of the season.
  const play = (g: Group, i: number) => {
    const ids = g.episodes.map((e) => e.id);
    router.push({ pathname: "/watch/[id]", params: { id: ids[i], queue: ids.slice(i + 1).join(",") } });
  };

  return (
    <ScrollView style={{ backgroundColor: C.bg }} contentContainerStyle={{ paddingBottom: 40 }}>
      <Stack.Screen options={{ title: show.title }} />
      <View style={styles.hero}>
        {art ? <Image source={art} style={StyleSheet.absoluteFill} contentFit="cover" /> : null}
        <Scrim />
        <View style={styles.heroText}>
          <Kicker>{(show.channel_name ?? "Influence TV").toUpperCase()}</Kicker>
          <Text style={styles.title}>{show.title}</Text>
        </View>
      </View>
      <View style={{ padding: PAD, gap: 12 }}>
        {show.description ? <Text style={styles.desc}>{show.description}</Text> : null}
        {group ? <Button label="Play" onPress={() => play(group, 0)} /> : <Text style={styles.desc}>No episodes yet.</Text>}
        {groups.length > 1 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {groups.map((g) => (
              <Pressable key={g.key} onPress={() => setPick(g.key)} style={[styles.tab, g.key === group?.key && styles.tabOn]}>
                <Text style={[styles.tabText, g.key === group?.key && { color: "#fff" }]}>{g.label}</Text>
              </Pressable>
            ))}
          </ScrollView>
        )}
        {group?.episodes.map((e, i) => {
          const p = progress[e.id];
          return (
            <Pressable key={e.id} style={styles.ep} onPress={() => play(group, i)}>
              <View style={styles.epArt}>
                <Image source={e.thumbnail_url ?? art} style={StyleSheet.absoluteFill} contentFit="cover" />
                {p && e.duration_seconds ? <View style={[styles.bar, { width: `${Math.min(100, (p.position / e.duration_seconds) * 100)}%` }]} /> : null}
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.epNum}>Episode {e.episode_number ?? i + 1}</Text>
                <Text style={styles.epTitle} numberOfLines={2}>
                  {e.title}
                </Text>
                <Text style={styles.epMeta}>{formatDuration(e.duration_seconds)}</Text>
              </View>
            </Pressable>
          );
        })}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  hero: { height: 220, justifyContent: "flex-end", backgroundColor: C.surface },
  heroText: { padding: PAD },
  title: { color: C.text, fontSize: 26, fontWeight: "900", marginTop: 4 },
  desc: { color: C.muted, fontSize: 15, lineHeight: 21 },
  tab: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 18, backgroundColor: C.surface2 },
  tabOn: { backgroundColor: C.accent },
  tabText: { color: C.muted, fontSize: 14, fontWeight: "700" },
  ep: { flexDirection: "row", gap: 12, alignItems: "center" },
  epArt: { width: 140, aspectRatio: 16 / 9, borderRadius: 6, overflow: "hidden", backgroundColor: C.surface3 },
  bar: { position: "absolute", left: 0, bottom: 0, height: 3, backgroundColor: C.accent },
  epNum: { color: C.cyan, fontSize: 12, fontWeight: "700" },
  epTitle: { color: C.text, fontSize: 15, fontWeight: "700", marginTop: 2 },
  epMeta: { color: C.faint, fontSize: 12, marginTop: 2 },
});
