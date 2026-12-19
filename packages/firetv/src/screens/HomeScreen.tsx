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
import { getContinueWatching, type RecentVideo } from "../lib/progress";
import { COLORS, SAFE } from "../lib/constants";
import {
  MAIN_SLUG,
  TRANSIT_SLUG,
  episodeLabel,
  formatDuration,
  type Channel,
  type NowPlaying,
  type ShowSummary,
  type VideoSummary,
} from "../lib/types";

type Props = StackScreenProps<RootStackParamList, "Home">;

type Status = "loading" | "ready" | "error";

interface HaggleEvent {
  id: string;
  slug: string;
  title: string;
  tagline: string | null;
  coverUrl: string | null;
  startsAt: string;
  phase: "upcoming" | "live" | "ended";
  channelSlug: string | null;
  sellers: { name: string }[];
}

const eventWhen = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

// TV rows skip vertical videos and Transit TV episodes (they have their own app).
const tvFriendly = (items: VideoSummary[]) =>
  items.filter((v) => !v.is_vertical && v.channel_slug !== TRANSIT_SLUG);

export function HomeScreen({ navigation }: Props) {
  const [channels, setChannels] = useState<Channel[]>([]);
  const [fresh, setFresh] = useState<VideoSummary[]>([]);
  const [trending, setTrending] = useState<VideoSummary[]>([]);
  const [shows, setShows] = useState<ShowSummary[]>([]);
  const [rows, setRows] = useState<{ channel: Channel; items: VideoSummary[] }[]>([]);
  const [resume, setResume] = useState<RecentVideo[]>([]);
  const [now, setNow] = useState<NowPlaying | null>(null);
  const [status, setStatus] = useState<Status>("loading");
  const [events, setEvents] = useState<HaggleEvent[]>([]);
  const [picked, setPicked] = useState<HaggleEvent | null>(null);

  const load = useCallback(async () => {
    void getContinueWatching().then(setResume);
    // Haggle TV events (launch nights, showcases); not essential.
    api
      .get<{ events?: HaggleEvent[] }>("/api/shop/home-promo")
      .then((d) => setEvents((d.events ?? []).filter((e) => e.phase !== "ended")))
      .catch(() => undefined);
    const [ch, nw, tr, sh, bc] = await Promise.allSettled([
      api.get<{ channels: Channel[] }>("/api/channels"),
      api.get<{ items: VideoSummary[] }>(
        "/api/browse?sort=new&limit=20&exclude_channel=transit-tv",
      ),
      api.get<{ items: VideoSummary[] }>(
        "/api/browse?sort=trending&limit=20&exclude_channel=transit-tv",
      ),
      api.get<ShowSummary[]>("/api/shows?limit=20"),
      api.get<{ channels: { channel: Channel; items: VideoSummary[] }[] }>(
        "/api/browse/by-channel?limit=16&shape=wide&exclude_channel=transit-tv",
      ),
    ]);
    // Transit TV (vertical micro dramas) lives in its own app; keep it off the TV.
    if (bc.status === "fulfilled")
      setRows(
        (bc.value.channels ?? [])
          .filter((r) => r.channel.slug !== TRANSIT_SLUG && !r.channel.is_feed)
          .map((r) => ({ ...r, items: tvFriendly(r.items) })),
      );
    if (ch.status === "fulfilled") {
      const main = (ch.value.channels ?? []).find((c) => c.slug === MAIN_SLUG || c.is_main);
      if (main) {
        api
          .get<{ item: NowPlaying | null }>(`/api/channels/${main.id}/now-playing`)
          .then((d) => setNow(d.item))
          .catch(() => undefined);
      }
    }
    if (sh.status === "fulfilled") setShows(sh.value ?? []);
    if (ch.status === "fulfilled") setChannels(ch.value.channels ?? []);
    if (nw.status === "fulfilled") setFresh(tvFriendly(nw.value.items ?? []));
    if (tr.status === "fulfilled") setTrending(tvFriendly(tr.value.items ?? []));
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

  // The main channel up top, like the website; the rest in the Channels row.
  const featured =
    channels.find((c) => c.slug === MAIN_SLUG) ??
    channels.find((c) => c.is_main) ??
    channels.find((c) => c.status === "active" && !c.is_feed);
  const others = channels.filter((c) => c.id !== featured?.id && !c.is_feed);
  const airs = (c: Channel) => c.status === "active" && c.mode !== "on_demand";
  // On-demand channels open their library; the rest play.
  const openChannel = (c: Channel) =>
    c.is_feed
      ? navigation.navigate("Transit", { slug: c.slug })
      : c.mode === "on_demand"
        ? navigation.navigate("Browse", { channel: c.slug })
        : navigation.navigate("ChannelPlayer", { channelId: c.id, slug: c.slug });
  const openVideo = (v: VideoSummary) =>
    navigation.navigate("VODPlayer", { videoId: v.id });

  const videoCards = (videos: VideoSummary[]) =>
    videos.map((v) => (
      <MediaCard
        key={v.id}
        title={v.title}
        subtitle={v.channel_name ?? v.creator_name ?? "Influence TV"}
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
              <Text style={styles.heroTitle} numberOfLines={2}>
                {now?.title ?? featured.current_show ?? featured.name}
              </Text>
              <Text style={styles.heroSub} numberOfLines={1}>
                {featured.name}
                {now?.nextTitle ? `  \u00B7  Up next: ${now.nextTitle}` : ""}
              </Text>
              <View style={styles.heroActions}>
                <Button
                  primary
                  hasTVPreferredFocus
                  label="Watch Live"
                  onSelect={() => openChannel(featured)}
                />
                <Button label="On Demand" onSelect={() => navigation.navigate("Browse")} />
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

      <Rail title="HAGGLE TV EVENTS">
        {events.map((e) => (
          <MediaCard
            key={e.id}
            title={e.title}
            subtitle={
              e.phase === "live"
                ? `Live now${e.sellers.length ? ` \u00B7 ${e.sellers[0].name}` : ""}`
                : eventWhen(e.startsAt)
            }
            imageUrl={e.coverUrl}
            badge={e.phase === "live" ? "live" : null}
            width={320}
            height={180}
            onSelect={() => {
              const ch = channels.find((c) => c.slug === (e.channelSlug ?? "haggle-tv"));
              if (e.phase === "live" && ch) navigation.navigate("ChannelPlayer", { channelId: ch.id, slug: ch.slug });
              else setPicked(e);
            }}
          />
        ))}
      </Rail>
      {picked ? (
        <View style={styles.eventInfo}>
          <Text style={styles.eventWhen}>{eventWhen(picked.startsAt)}</Text>
          <Text style={styles.eventTitle}>{picked.title}</Text>
          {picked.tagline ? <Text style={styles.eventBody}>{picked.tagline}</Text> : null}
          {picked.sellers.length ? (
            <Text style={styles.eventBody}>With {picked.sellers.map((s) => s.name).join(", ")}</Text>
          ) : null}
          <Text style={styles.eventBody}>
            RSVP free for a reminder on your phone: influencetvnetwork.com/events/{picked.slug}
          </Text>
        </View>
      ) : null}

      <Rail title="CONTINUE WATCHING">
        {resume.map((v) => (
          <MediaCard
            key={v.id}
            title={v.title}
            subtitle={v.subtitle ?? null}
            imageUrl={v.thumbnail_url}
            corner={v.duration ? `${Math.round((v.position / v.duration) * 100)}%` : null}
            width={320}
            height={180}
            onSelect={() => navigation.navigate("VODPlayer", { videoId: v.id })}
          />
        ))}
      </Rail>

      <Rail title="CHANNELS">
        {others.map((c) => (
          <MediaCard
            key={c.id}
            title={c.name}
            subtitle={
              airs(c)
                ? (c.current_show ?? "On air")
                : c.mode === "on_demand"
                  ? "On demand"
                  : (c.current_show ?? "Off air")
            }
            imageUrl={c.thumbnail_url}
            badge={airs(c) ? "live" : c.requires_premium ? "premium" : null}
            corner={c.number ? `CH ${c.number}` : null}
            width={240}
            height={240}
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

      {rows.map(({ channel, items }) => (
        <Rail key={channel.id} title={channel.name.toUpperCase()}>
          {[
            ...videoCards(items),
            <MediaCard
              key="all"
              title={`All of ${channel.name}`}
              subtitle="See everything"
              imageUrl={channel.thumbnail_url}
              width={180}
              height={180}
              onSelect={() => navigation.navigate("Browse", { channel: channel.slug })}
            />,
          ]}
        </Rail>
      ))}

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
  heroActions: { flexDirection: "row", gap: 16, marginTop: 24 },
  message: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.black,
    gap: 14,
  },
  messageTitle: { color: COLORS.white, fontSize: 40, fontWeight: "800" },
  messageBody: { color: COLORS.textSecondary, fontSize: 24, marginBottom: 16 },
  eventInfo: {
    marginHorizontal: SAFE.x,
    marginTop: -8,
    marginBottom: 16,
    padding: 20,
    borderRadius: 10,
    backgroundColor: COLORS.surface2,
  },
  eventWhen: { color: COLORS.cyan, fontSize: 18, fontWeight: "700" },
  eventTitle: { color: COLORS.white, fontSize: 26, fontWeight: "800", marginTop: 4 },
  eventBody: { color: COLORS.textSecondary, fontSize: 18, marginTop: 6 },
});
