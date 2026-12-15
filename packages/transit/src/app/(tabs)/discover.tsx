import React, { useCallback, useEffect, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { router } from "expo-router";
import { Image } from "expo-image";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { CoinCount, Loading, Message, Poster, Scrim, Shelf, Tag, text } from "@/components/ui";
import { api } from "@/lib/api";
import { C, F, PAD, R } from "@/lib/theme";
import type { Home, ShowCard } from "@/lib/types";
import { continueWatching, useProgress } from "@/store/progress";
import { useWallet } from "@/store/wallet";

const openShow = (slug: string) => router.push({ pathname: "/show/[slug]", params: { slug } });

/** Discover: where you left off, what's featured, and a shelf per category. */
export default function Discover() {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const wallet = useWallet((s) => s.wallet);
  const shows = useProgress((s) => s.shows);
  const [home, setHome] = useState<Home | null>(null);
  const [error, setError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      setHome(await api.get<Home>("/api/transit/home"));
      setError(false);
    } catch {
      setError(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const refresh = async () => {
    setRefreshing(true);
    await Promise.all([load(), useWallet.getState().refresh()]);
    setRefreshing(false);
  };

  if (!home && error) return <Message title="Can't reach Transit TV" body="Check your connection and try again." />;
  if (!home) return <Loading />;

  const posterW = Math.min(150, Math.round((width - PAD * 2 - 24) / 2.6));
  const hero = (home.carousel ?? home.featured)[0];
  const resume = continueWatching(shows);

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: C.bg }}
      contentContainerStyle={{ paddingBottom: 40 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={C.amber} />}
    >
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <Text style={styles.brand}>Transit TV</Text>
        {wallet ? (
          <Pressable onPress={() => router.push("/wallet")} accessibilityLabel={`${wallet.coins} coins`}>
            <CoinCount coins={wallet.coins} />
          </Pressable>
        ) : null}
      </View>
      <Text style={[text.muted, { paddingHorizontal: PAD }]}>Short shows that move you.</Text>

      {hero ? <Hero show={hero} width={width - PAD * 2} /> : null}

      <Shelf
        title="Continue watching"
        data={resume}
        keyOf={(p) => p.showSlug}
        render={(p) => (
          <Poster
            width={posterW}
            title={p.showTitle}
            image={p.image}
            subtitle={`Episode ${p.episodeIndex} of ${p.episodeCount}`}
            progress={p.episodeCount ? p.episodeIndex / p.episodeCount : undefined}
            onPress={() => router.push({ pathname: "/play/[id]", params: { id: p.episodeId } })}
          />
        )}
      />

      <Shelf title="Must-sees" data={home.mustSees.slice(1)} keyOf={(s) => s.id} render={(s) => <ShowPoster show={s} width={posterW} />} />
      <Shelf title="Trending" data={home.trending} keyOf={(s) => s.id} render={(s) => <ShowPoster show={s} width={posterW} />} />
      <Shelf title="New releases" data={home.newReleases} keyOf={(s) => s.id} render={(s) => <ShowPoster show={s} width={posterW} />} />
      <Shelf title="Hidden gems" data={home.hiddenGems} keyOf={(s) => s.id} render={(s) => <ShowPoster show={s} width={posterW} />} />

      {home.shelves.map((shelf) => (
        <View key={shelf.id}>
          <Shelf title={shelf.name} data={shelf.shows} keyOf={(s) => s.id} render={(s) => <ShowPoster show={s} width={posterW} />} />
          <Pressable onPress={() => router.push({ pathname: "/browse", params: { category: shelf.id } })} style={styles.more}>
            <Text style={styles.moreText}>More {shelf.name.toLowerCase()} ›</Text>
          </Pressable>
        </View>
      ))}

      {(home.genreShelves ?? []).map((g) => (
        <View key={g.id}>
          <Shelf title={g.name} data={g.shows} keyOf={(s) => s.id} render={(s) => <ShowPoster show={s} width={posterW} />} />
          <Pressable onPress={() => router.push({ pathname: "/browse", params: { tag: g.name } })} style={styles.more}>
            <Text style={styles.moreText}>More {g.name} ›</Text>
          </Pressable>
        </View>
      ))}
    </ScrollView>
  );
}

function ShowPoster({ show, width }: { show: ShowCard; width: number }) {
  return (
    <Poster
      width={width}
      title={show.title}
      image={show.image_url}
      category={show.category}
      subtitle={`${show.episode_count} episodes${show.free_episodes === null ? " · free" : ""}`}
      onPress={() => openShow(show.slug)}
    />
  );
}

function Hero({ show, width }: { show: ShowCard; width: number }) {
  const height = Math.round(width * 1.15);
  return (
    <Pressable onPress={() => openShow(show.slug)} style={[styles.hero, { width, height }]} accessibilityRole="button" accessibilityLabel={show.title}>
      {show.banner_url || show.image_url ? (
        <Image source={show.poster_url ?? show.image_url ?? show.banner_url} style={StyleSheet.absoluteFill} contentFit="cover" />
      ) : null}
      <Scrim />
      <View style={styles.heroText}>
        <Tag category={show.category} />
        <Text style={[text.hero, { marginTop: 8 }]} numberOfLines={2}>
          {show.title}
        </Text>
        {show.description ? (
          <Text style={[text.muted, { marginTop: 6, color: C.ink }]} numberOfLines={2}>
            {show.description}
          </Text>
        ) : null}
        <Text style={[text.caption, { marginTop: 8 }]}>
          {show.episode_count} episodes{show.free_episodes !== null ? ` · first ${show.free_episodes} free` : " · all free"}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: PAD, paddingBottom: 4 },
  brand: { fontFamily: F.display, fontSize: 24, color: C.ink },
  hero: { marginHorizontal: PAD, marginTop: 16, borderRadius: R.lg, overflow: "hidden", backgroundColor: C.raised, justifyContent: "flex-end" },
  heroText: { padding: PAD },
  more: { paddingHorizontal: PAD, paddingTop: 10 },
  moreText: { fontFamily: F.strong, fontSize: 14, color: C.amber },
});
