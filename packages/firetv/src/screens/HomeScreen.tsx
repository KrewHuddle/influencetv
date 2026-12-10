import React, { useCallback, useState } from "react";
import { Image, ScrollView, StyleSheet, Text, View } from "react-native";
import { useFocusEffect } from "@react-navigation/native";
import type { StackScreenProps } from "@react-navigation/stack";
import LinearGradient from "react-native-linear-gradient";
import type { RootStackParamList } from "../navigation/RootNavigator";
import { Button } from "../components/Button";
import { MediaCard } from "../components/MediaCard";
import { Rail } from "../components/Rail";
import { TopNav } from "../components/TopNav";
import { api } from "../lib/api";
import { COLORS, SAFE } from "../lib/constants";
import {
  TRANSIT_SLUG,
  episodeLabel,
  formatDuration,
  type Channel,
  type FeedItem,
  type ShowSummary,
  type VideoSummary,
} from "../lib/types";

type Props = StackScreenProps<RootStackParamList, "Home">;

type Status = "loading" | "ready" | "error";

export function HomeScreen({ navigation }: Props) {
  const [channels, setChannels] = useState<Channel[]>([]);
  const [fresh, setFresh] = useState<VideoSummary[]>([]);
  const [trending, setTrending] = useState<VideoSummary[]>([]);
  const [shows, setShows] = useState<ShowSummary[]>([]);
  const [transit, setTransit] = useState<FeedItem[]>([]);
  const [status, setStatus] = useState<Status>("loading");

  const load = useCallback(async () => {
    const [ch, nw, tr, sh, tt] = await Promise.allSettled([
      api.get<{ channels: Channel[] }>("/api/channels"),
      api.get<{ items: VideoSummary[] }>(
        "/api/browse?sort=new&limit=20&playable=native",
      ),
      api.get<{ items: VideoSummary[] }>(
        "/api/browse?sort=trending&limit=20&playable=native",
      ),
      api.get<ShowSummary[]>("/api/shows?limit=20"),
      api.get<{ items: FeedItem[] }>(
        `/api/channels/slug/${TRANSIT_SLUG}/feed?limit=16`,
      ),
    ]);
    if (sh.status === "fulfilled") setShows(sh.value ?? []);
    if (tt.status === "fulfilled")
      setTransit((tt.value.items ?? []).filter((i) => i.hls_url));
    if (ch.status === "fulfilled") setChannels(ch.value.channels ?? []);
    if (nw.status === "fulfilled") setFresh(nw.value.items ?? []);
    if (tr.status === "fulfilled") setTrending(tr.value.items ?? []);
    const allFailed = [ch, nw, tr].every((r) => r.status === "rejected");
    // Keep showing what we have if a later refresh fails.
    setStatus((prev) =>
      allFailed ? (prev === "ready" ? "ready" : "error") : "ready",
    );
  }, []);

  // Refetch whenever Home regains focus so "on air" state stays current.
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const live = channels.filter((c) => c.status === "active" && !c.is_feed);
  const featured = live[0];
  const openChannel = (c: Channel) =>
    c.is_feed
      ? navigation.navigate("Transit", { slug: c.slug })
      : navigation.navigate("ChannelPlayer", { channelId: c.id, slug: c.slug });
  const openVideo = (v: VideoSummary) =>
    navigation.navigate("VODPlayer", { videoId: v.id });

  const videoCards = (videos: VideoSummary[]) =>
    videos.map((v) => (
      <MediaCard
        key={v.id}
        title={v.title}
        subtitle={v.creator_name ?? "Influence TV"}
        imageUrl={v.thumbnail_url}
        badge={v.is_premium ? "premium" : null}
        corner={formatDuration(v.duration_seconds)}
        width={320}
        height={180}
        onSelect={() => openVideo(v)}
      />
    ));

  if (status === "error") {
    return (
      <View style={styles.message}>
        <Text style={styles.messageTitle}>Can\u2019t reach Influence TV</Text>
        <Text style={styles.messageBody}>
          Check your internet connection and try again.
        </Text>
        <Button
          primary
          hasTVPreferredFocus
          label="Try Again"
          onSelect={() => {
            setStatus("loading");
            void load();
          }}
        />
      </View>
    );
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <TopNav />

      <View style={styles.hero}>
        {featured?.banner_url || featured?.thumbnail_url ? (
          <Image
            source={{
              uri: (featured.banner_url ?? featured.thumbnail_url) as string,
            }}
            style={StyleSheet.absoluteFill}
            resizeMode="cover"
          />
        ) : null}
        <LinearGradient
          colors={[
            "rgba(10,11,13,0.95)",
            "rgba(10,11,13,0.55)",
            "rgba(10,11,13,0.1)",
          ]}
          start={{ x: 0, y: 0.5 }}
          end={{ x: 1, y: 0.5 }}
          style={StyleSheet.absoluteFill}
        />
        <View style={styles.heroText}>
          {featured ? (
            <>
              <View style={styles.onAir}>
                <Text style={styles.onAirText}>ON AIR</Text>
              </View>
              <Text style={styles.heroTitle} numberOfLines={1}>
                {featured.current_show ?? featured.name}
              </Text>
              <Text style={styles.heroSub} numberOfLines={1}>
                {featured.current_show
                  ? featured.name
                  : (featured.genre ?? "Streaming now")}
              </Text>
              <View style={styles.heroActions}>
                <Button
                  primary
                  hasTVPreferredFocus
                  label="Watch Live"
                  onSelect={() => openChannel(featured)}
                />
              </View>
            </>
          ) : (
            <>
              <Text style={styles.heroTitle}>
                {status === "loading"
                  ? "Loading\u2026"
                  : "Nothing on air right now"}
              </Text>
              <Text style={styles.heroSub}>
                Live TV · On Demand · 24/7 channels
              </Text>
              {status === "ready" && (
                <View style={styles.heroActions}>
                  <Button
                    primary
                    hasTVPreferredFocus
                    label="Browse On Demand"
                    onSelect={() => navigation.navigate("Browse")}
                  />
                </View>
              )}
            </>
          )}
        </View>
      </View>

      <Rail title="LIVE CHANNELS">
        {channels.map((c) => (
          <MediaCard
            key={c.id}
            title={c.name}
            subtitle={
              c.status === "active"
                ? (c.current_show ?? "On air")
                : (c.current_show ?? "Off air")
            }
            imageUrl={c.thumbnail_url}
            badge={
              c.status === "active"
                ? "live"
                : c.requires_premium
                  ? "premium"
                  : null
            }
            corner={c.number ? `CH ${c.number}` : null}
            width={200}
            height={300}
            onSelect={() => openChannel(c)}
          />
        ))}
      </Rail>

      <Rail title="SHOWS">
        {shows.map((s) => (
          <MediaCard
            key={s.id}
            title={s.title}
            subtitle={
              s.episode_count
                ? `${s.episode_count} episode${s.episode_count === 1 ? "" : "s"}`
                : (s.channel_name ?? null)
            }
            imageUrl={s.image_url}
            width={200}
            height={300}
            onSelect={() => navigation.navigate("Show", { slug: s.slug })}
          />
        ))}
      </Rail>

      <Rail title="TRANSIT TV · QUICK WATCHES">
        {transit.map((t) => (
          <MediaCard
            key={t.id}
            title={t.title}
            subtitle={
              t.show_title
                ? [
                    t.show_title,
                    episodeLabel(t.season_number, t.episode_number),
                  ]
                    .filter(Boolean)
                    .join(" \u00B7 ")
                : (t.from_channel_name ?? "Transit TV")
            }
            imageUrl={t.thumbnail_url}
            corner={formatDuration(t.duration_seconds)}
            width={320}
            height={180}
            onSelect={() =>
              navigation.navigate("Transit", {
                slug: TRANSIT_SLUG,
                startId: t.id,
              })
            }
          />
        ))}
      </Rail>

      <Rail title="NEW RELEASES">{videoCards(fresh)}</Rail>
      <Rail title="TRENDING">{videoCards(trending)}</Rail>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.black },
  content: { paddingHorizontal: SAFE.x, paddingVertical: SAFE.y },
  hero: {
    height: 340,
    borderRadius: 4,
    overflow: "hidden",
    backgroundColor: COLORS.surface1,
    justifyContent: "center",
  },
  heroText: { paddingHorizontal: 40, maxWidth: 900 },
  onAir: {
    alignSelf: "flex-start",
    backgroundColor: COLORS.live,
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 2,
    marginBottom: 12,
  },
  onAirText: {
    color: COLORS.white,
    fontSize: 15,
    fontWeight: "800",
    letterSpacing: 1,
  },
  heroTitle: { color: COLORS.white, fontSize: 52, fontWeight: "800" },
  heroSub: { color: COLORS.textSecondary, fontSize: 24, marginTop: 6 },
  heroActions: { flexDirection: "row", marginTop: 24 },
  message: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.black,
    gap: 14,
  },
  messageTitle: { color: COLORS.white, fontSize: 40, fontWeight: "800" },
  messageBody: { color: COLORS.textSecondary, fontSize: 24, marginBottom: 16 },
});
