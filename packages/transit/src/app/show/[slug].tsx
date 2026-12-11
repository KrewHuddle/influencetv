import React, { useCallback, useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { Image } from "expo-image";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Paywall } from "@/components/Paywall";
import { Button, Coin, Loading, Message, Scrim, Tag, text } from "@/components/ui";
import { api } from "@/lib/api";
import { C, F, PAD, R } from "@/lib/theme";
import type { Episode, ShowPage } from "@/lib/types";
import { useProgress } from "@/store/progress";

/** A show: what it's about, where you are, and every episode as a numbered tile. */
export default function Show() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const { width } = useWindowDimensions();
  const saved = useProgress((s) => s.shows[slug]);
  const [page, setPage] = useState<ShowPage | null>(null);
  const [error, setError] = useState(false);
  const [locked, setLocked] = useState<Episode | null>(null);

  const load = useCallback(async () => {
    try {
      setPage(await api.get<ShowPage>(`/api/transit/shows/${slug}`));
    } catch {
      setError(true);
    }
  }, [slug]);

  useEffect(() => {
    void load();
  }, [load]);
  // Back from the player: unlocks may have changed.
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  if (error) return <Message title="Show not found" body="It may have moved. Try Discover." />;
  if (!page) return <Loading />;

  const { show, episodes } = page;
  const resumeAt = saved ? episodes.find((e) => e.id === saved.episodeId) : null;
  const start = resumeAt ?? episodes[0];
  const cols = 5;
  const tile = Math.floor((width - PAD * 2 - 8 * (cols - 1)) / cols);
  const open = (e: Episode) => (e.locked ? setLocked(e) : router.push({ pathname: "/play/[id]", params: { id: e.id } }));

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <ScrollView contentContainerStyle={{ paddingBottom: 48 }}>
        <View style={{ height: Math.round(width * 1.1), backgroundColor: C.raised, justifyContent: "flex-end" }}>
          {show.image_url ? <Image source={show.poster_url ?? show.image_url} style={StyleSheet.absoluteFill} contentFit="cover" /> : null}
          <Scrim />
          <View style={{ padding: PAD }}>
            <Tag category={show.category} />
            <Text style={[text.hero, { marginTop: 8 }]}>{show.title}</Text>
            <Text style={[text.caption, { marginTop: 6 }]}>
              {episodes.length} episodes
              {show.free_episodes !== null ? ` · first ${show.free_episodes} free, then ${show.coin_price} coins each` : " · all free"}
            </Text>
          </View>
        </View>

        <View style={{ padding: PAD, gap: 14 }}>
          {start ? (
            <Button
              label={resumeAt ? `Continue: Episode ${resumeAt.episode_index}` : "Play Episode 1"}
              icon={start.locked ? "lock-closed" : "play"}
              onPress={() => open(start)}
            />
          ) : null}
          {show.description ? <Text style={[text.body, { color: C.muted }]}>{show.description}</Text> : null}

          <Text style={[text.overline, { marginTop: 8 }]}>EPISODES</Text>
          <View style={styles.grid}>
            {episodes.map((e) => {
              const current = saved?.episodeId === e.id;
              return (
                <Pressable
                  key={e.id}
                  onPress={() => open(e)}
                  style={({ pressed }) => [
                    styles.tile,
                    { width: tile, height: tile },
                    current && { borderColor: C.amber },
                    pressed && { opacity: 0.75 },
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={`Episode ${e.episode_index}${e.locked ? `, locked, ${e.coin_price} coins` : ""}`}
                >
                  <Text style={[styles.num, e.locked && { color: C.muted }]}>{e.episode_index}</Text>
                  {e.locked ? (
                    <View style={styles.corner}>
                      <Ionicons name="lock-closed" size={11} color={C.muted} />
                    </View>
                  ) : current ? (
                    <View style={styles.corner}>
                      <Ionicons name="play" size={11} color={C.amber} />
                    </View>
                  ) : null}
                </Pressable>
              );
            })}
          </View>
          {show.free_episodes !== null ? (
            <View style={styles.note}>
              <Coin size={14} />
              <Text style={text.caption}>Locked episodes: {show.coin_price} coins, a short ad, or free with the Transit Pass.</Text>
            </View>
          ) : null}
        </View>
      </ScrollView>
      {locked ? (
        <Paywall
          visible
          videoId={locked.id}
          episodeIndex={locked.episode_index}
          showTitle={show.title}
          price={locked.coin_price ?? show.coin_price}
          onClose={() => setLocked(null)}
          onUnlocked={() => {
            const id = locked.id;
            setLocked(null);
            void load();
            router.push({ pathname: "/play/[id]", params: { id } });
          }}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  tile: { borderRadius: R.md, backgroundColor: C.raised, borderWidth: 1, borderColor: C.line, alignItems: "center", justifyContent: "center" },
  num: { fontFamily: F.title, fontSize: 18, color: C.ink },
  corner: { position: "absolute", top: 6, right: 6 },
  note: { flexDirection: "row", alignItems: "center", gap: 8 },
});
