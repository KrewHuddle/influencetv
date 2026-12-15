import React, { useCallback, useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { Image } from "expo-image";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Paywall } from "@/components/Paywall";
import { Button, Coin, Loading, Message, Poster, Scrim, Shelf, Tag, text } from "@/components/ui";
import { api } from "@/lib/api";
import { C, F, PAD, R } from "@/lib/theme";
import type { Episode, ShowPage } from "@/lib/types";
import { useMyList, useProgress } from "@/store/progress";

/** A show: what it's about, where you are, and every episode as a numbered tile. */
export default function Show() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const { width } = useWindowDimensions();
  const saved = useProgress((s) => s.shows[slug]);
  const [page, setPage] = useState<ShowPage | null>(null);
  const [error, setError] = useState(false);
  const [locked, setLocked] = useState<Episode | null>(null);
  const [all, setAll] = useState(false);
  const saved2 = useMyList((s) => s.shows.some((x) => x.slug === slug));
  const toggleList = useMyList((s) => s.toggle);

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
  const cols = 3;
  const tile = Math.floor((width - PAD * 2 - 10 * (cols - 1)) / cols);
  const shown = all ? episodes : episodes.slice(0, 12);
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
            {page.channel ? (
              <View style={styles.from}>
                {page.channel.logo_url ? <Image source={page.channel.logo_url} style={styles.fromLogo} contentFit="cover" /> : null}
                <Text style={text.caption}>
                  From <Text style={{ color: C.ink, fontFamily: F.strong }}>{page.channel.name}</Text>
                </Text>
              </View>
            ) : null}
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
          <Button
            kind="quiet"
            icon={saved2 ? "checkmark" : "add"}
            label={saved2 ? "In My List" : "My List"}
            onPress={() => toggleList({ slug: show.slug, title: show.title, image: show.poster_url ?? show.image_url })}
          />
          {show.tags?.length ? (
            <View style={styles.tags}>
              {show.tags.map((t) => (
                <Pressable key={t} onPress={() => router.push({ pathname: "/browse", params: { tag: t } })} style={styles.tagChip} accessibilityRole="button">
                  <Text style={styles.tagText}>{t}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
          {show.description ? <Text style={[text.body, { color: C.muted }]}>{show.description}</Text> : null}

          <Text style={[text.overline, { marginTop: 8 }]}>EPISODES</Text>
          <View style={styles.grid}>
            {shown.map((e) => {
              const current = saved?.episodeId === e.id;
              return (
                <Pressable
                  key={e.id}
                  onPress={() => open(e)}
                  style={({ pressed }) => [styles.card, { width: tile }, current && { borderColor: C.amber }, pressed && { opacity: 0.75 }]}
                  accessibilityRole="button"
                  accessibilityLabel={`Episode ${e.episode_index}${e.locked ? `, locked, ${e.coin_price} coins` : ""}`}
                >
                  <View style={{ width: "100%", aspectRatio: 3 / 4, backgroundColor: C.bg }}>
                    {e.thumbnail_url ? (
                      <Image source={e.thumbnail_url} style={[StyleSheet.absoluteFill, e.locked && { opacity: 0.45 }]} contentFit="cover" />
                    ) : null}
                    {e.locked ? (
                      <View style={styles.lock}>
                        <Ionicons name="lock-closed" size={12} color={C.ink} />
                      </View>
                    ) : current ? (
                      <View style={styles.lock}>
                        <Ionicons name="play" size={12} color={C.amber} />
                      </View>
                    ) : null}
                  </View>
                  <View style={{ padding: 8 }}>
                    <Text style={[styles.ep, current && { color: C.amber }]}>EP.{e.episode_index}</Text>
                    <Text style={text.caption} numberOfLines={1}>
                      {e.locked ? `${e.coin_price} coins` : e.duration_seconds ? `${Math.max(1, Math.round(e.duration_seconds / 60))} min` : " "}
                    </Text>
                  </View>
                </Pressable>
              );
            })}
          </View>
          {!all && episodes.length > 12 ? (
            <Button kind="quiet" label={`View more (${episodes.length - 12} episodes)`} onPress={() => setAll(true)} />
          ) : null}
          {show.free_episodes !== null ? (
            <View style={styles.note}>
              <Coin size={14} />
              <Text style={text.caption}>Locked episodes: {show.coin_price} coins (earn them free with short ads), or free with the Transit Pass.</Text>
            </View>
          ) : null}
        </View>
        {page.channel && (page.moreFromChannel ?? []).length ? (
          <Shelf
            title={`More from ${page.channel.name}`}
            data={page.moreFromChannel}
            keyOf={(r) => r.id}
            render={(r) => (
              <Poster
                width={120}
                title={r.title}
                image={r.image_url}
                category={r.category}
                onPress={() => router.push({ pathname: "/show/[slug]", params: { slug: r.slug } })}
              />
            )}
          />
        ) : null}
        <Shelf
          title="More like this"
          data={page.recommended ?? []}
          keyOf={(r) => r.id}
          render={(r) => (
            <Poster
              width={120}
              title={r.title}
              image={r.image_url}
              category={r.category}
              onPress={() => router.push({ pathname: "/show/[slug]", params: { slug: r.slug } })}
            />
          )}
        />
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
  from: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 4 },
  fromLogo: { width: 18, height: 18, borderRadius: 9 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  card: { borderRadius: R.md, backgroundColor: C.raised, borderWidth: 1, borderColor: C.line, overflow: "hidden" },
  lock: { position: "absolute", top: 6, right: 6, width: 22, height: 22, borderRadius: 11, backgroundColor: C.scrim, alignItems: "center", justifyContent: "center" },
  ep: { fontFamily: F.bold, fontSize: 14, color: C.ink },
  tags: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  tagChip: { borderWidth: 1, borderColor: C.line, borderRadius: R.pill, paddingHorizontal: 12, paddingVertical: 5 },
  tagText: { fontFamily: F.medium, fontSize: 13, color: C.muted },
  note: { flexDirection: "row", alignItems: "center", gap: 8 },
});
