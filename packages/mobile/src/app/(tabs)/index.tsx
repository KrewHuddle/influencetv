import React, { useCallback, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { Image } from "expo-image";
import { LinearPlayer } from "@/components/LinearPlayer";
import { Button, Card, Kicker, Message, Rail } from "@/components/ui";
import { api } from "@/lib/api";
import { MAIN_SLUG, SITE_URL, TRANSIT_SLUG } from "@/lib/config";
import * as WebBrowser from "expo-web-browser";
import { openTransitTV } from "@/lib/transit";
import { C, PAD } from "@/lib/theme";
import { formatDuration, type Channel, type NowPlaying, type ShowSummary, type VideoSummary } from "@/lib/types";
import { continueWatching, useLibrary } from "@/store/library";

interface HagglePromo {
  events?: { id: string; slug: string; title: string; coverUrl: string | null; startsAt: string; phase: "upcoming" | "live" | "ended"; channelSlug: string | null; sellers: { name: string }[] }[];
  live: { id: string; title: string | null; seller_name: string; channel_slug: string | null; auction_title: string | null; auction_image: string | null }[];
  upcoming: { id: string; title: string | null; starts_at: string; seller_name: string; image: string | null; items: number }[];
}

interface ByChannel {
  channels: { channel: Channel; items: VideoSummary[] }[];
}

export default function Home() {
  const { width } = useWindowDimensions();
  const [channels, setChannels] = useState<Channel[]>([]);
  const [shows, setShows] = useState<ShowSummary[]>([]);
  const [rows, setRows] = useState<ByChannel["channels"]>([]);
  const [now, setNow] = useState<NowPlaying | null>(null);
  const [haggle, setHaggle] = useState<HagglePromo | null>(null);
  const [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const progress = useLibrary((s) => s.progress);
  const myList = useLibrary((s) => s.myList);

  const load = useCallback(async () => {
    const [ch, sh, bc] = await Promise.allSettled([
      api.get<{ channels: Channel[] }>("/api/channels"),
      api.get<ShowSummary[]>("/api/shows?limit=20"),
      api.get<ByChannel>(`/api/browse/by-channel?limit=16&exclude_channel=${TRANSIT_SLUG}`),
    ]);
    if (ch.status === "fulfilled") setChannels(ch.value.channels ?? []);
    // Haggle TV live auctions and upcoming shows (not essential: ignore failures).
    void api.get<HagglePromo>("/api/shop/home-promo").then(setHaggle).catch(() => undefined);
    if (sh.status === "fulfilled") setShows((sh.value ?? []).filter((s) => s.channel_slug !== TRANSIT_SLUG));
    if (bc.status === "fulfilled") setRows((bc.value.channels ?? []).filter((r) => !r.channel.is_feed && r.channel.slug !== TRANSIT_SLUG));
    setFailed([ch, sh, bc].every((r) => r.status === "rejected"));
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  const main = channels.find((c) => c.slug === MAIN_SLUG) ?? channels.find((c) => c.is_main) ?? null;
  const others = channels.filter((c) => c.id !== main?.id && !c.is_feed);
  const resume = continueWatching(progress);
  const card = Math.round((width - PAD * 2 - 12) / 2.3);

  if (failed && !channels.length) {
    return (
      <Message title="Can’t reach Influence TV" body="Check your internet connection and try again.">
        <Button label="Try again" onPress={() => void load()} />
      </Message>
    );
  }

  const video = (v: VideoSummary, sub?: string | null) => (
    <Card
      title={v.title}
      subtitle={sub ?? v.creator_name}
      image={v.thumbnail_url}
      corner={formatDuration(v.duration_seconds)}
      width={card}
      onPress={() => router.push(`/watch/${v.id}`)}
    />
  );

  return (
    <SafeAreaView style={styles.safe} edges={["top"]}>
      <ScrollView
        contentContainerStyle={{ paddingBottom: 32 }}
        refreshControl={
          <RefreshControl
            tintColor={C.accent}
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              await load();
              setRefreshing(false);
            }}
          />
        }
      >
        <View style={styles.bar}>
          <Image source={require("../../../assets/icon.png")} style={styles.logo} contentFit="cover" />
          <Text style={styles.word}>
            INFLUENCE <Text style={{ color: C.accent }}>TV</Text>
          </Text>
        </View>

        {main ? (
          <View>
            <LinearPlayer channel={main} muted onNowPlaying={setNow} />
            <View style={styles.onAir}>
              <Kicker color={C.live}>● ON AIR · {main.name.toUpperCase()}</Kicker>
              <Text style={styles.nowTitle} numberOfLines={2}>
                {now?.title ?? main.current_show ?? main.name}
              </Text>
              <Button label="Watch live" onPress={() => router.push(`/live/${main.slug}`)} style={{ alignSelf: "flex-start", marginTop: 10 }} />
            </View>
          </View>
        ) : null}

        <Rail
          title="Haggle TV · Events"
          data={(haggle?.events ?? []).filter((e) => e.phase !== "ended")}
          keyOf={(e) => e.id}
          action={{ label: "All events", onPress: () => void WebBrowser.openBrowserAsync(`${SITE_URL}/events`) }}
          render={(e) => (
            <Card
              title={e.title}
              subtitle={
                e.phase === "live"
                  ? `Live now${e.sellers.length ? ` · ${e.sellers[0].name}` : ""}`
                  : `${new Date(e.startsAt).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`
              }
              image={e.coverUrl}
              badge={e.phase === "live" ? "live" : undefined}
              width={card}
              onPress={() => router.push(`/events/${e.slug}`)}
            />
          )}
        />
        {!(haggle?.live?.length || haggle?.upcoming?.length || haggle?.events?.length) ? (
          <Pressable
            onPress={() => void WebBrowser.openBrowserAsync(`${SITE_URL}/shop/shows`)}
            accessibilityRole="link"
            accessibilityLabel="Haggle TV live shopping"
            style={({ pressed }) => [styles.transit, styles.haggle, pressed && { opacity: 0.85 }]}
          >
            <View style={{ flex: 1 }}>
              <Text style={[styles.transitKicker, { color: "#ff2ea6" }]}>HAGGLE TV · LIVE SHOPPING</Text>
              <Text style={styles.transitTitle}>Live auctions and deals.</Text>
              <Text style={styles.transitBody}>Bid live, grab flash deals and win giveaways. See upcoming shows or start selling.</Text>
            </View>
            <Text style={[styles.transitCta, { color: "#ff2ea6" }]}>Shop ›</Text>
          </Pressable>
        ) : null}
        <Rail
          title="Haggle TV · Live auctions"
          data={[
            ...(haggle?.live ?? []).map((l) => ({ kind: "live" as const, ...l })),
            ...(haggle?.upcoming ?? []).map((u) => ({ kind: "soon" as const, ...u })),
          ]}
          keyOf={(h) => h.id}
          action={{ label: "All shows", onPress: () => void WebBrowser.openBrowserAsync(`${SITE_URL}/shop/shows`) }}
          render={(h) =>
            h.kind === "live" ? (
              <Card
                title={h.auction_title ? `Bidding: ${h.auction_title}` : h.title ?? `${h.seller_name} is live`}
                subtitle={h.seller_name}
                image={h.auction_image}
                badge="live"
                width={card}
                onPress={() => h.channel_slug && router.push(`/live/${h.channel_slug}`)}
              />
            ) : (
              <Card
                title={h.title ?? `${h.seller_name}'s show`}
                subtitle={`${new Date(h.starts_at).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })} · ${h.seller_name}`}
                image={h.image}
                width={card}
                onPress={() => void WebBrowser.openBrowserAsync(`${SITE_URL}/shop/shows/${h.id}`)}
              />
            )
          }
        />
        <Rail
          title="Continue Watching"
          data={resume}
          keyOf={(p) => p.id}
          render={(p) => (
            <Card
              title={p.title}
              subtitle={p.subtitle}
              image={p.thumbnail_url}
              width={card}
              progress={p.duration_seconds ? p.position / p.duration_seconds : undefined}
              onPress={() => router.push(`/watch/${p.id}`)}
            />
          )}
        />
        <Rail
          title="My List"
          data={myList}
          keyOf={(v) => v.id}
          render={(v) => (
            <Card title={v.title} subtitle={v.subtitle} image={v.thumbnail_url} width={card} onPress={() => router.push(`/watch/${v.id}`)} />
          )}
        />
        <Rail
          title="Shows"
          data={shows}
          keyOf={(s) => s.id}
          render={(s) => (
            <Card
              title={s.title}
              subtitle={s.episode_count ? `${s.episode_count} episode${s.episode_count === 1 ? "" : "s"}` : s.channel_name}
              image={s.image_url}
              width={Math.round(card * 0.72)}
              ratio={2 / 3}
              onPress={() => router.push(`/show/${s.slug}`)}
            />
          )}
        />
        <Pressable
          onPress={openTransitTV}
          accessibilityRole="link"
          accessibilityLabel="Get the Transit TV app"
          style={({ pressed }) => [styles.transit, pressed && { opacity: 0.85 }]}
        >
          <View style={{ flex: 1 }}>
            <Text style={styles.transitKicker}>NEW · TRANSIT TV</Text>
            <Text style={styles.transitTitle}>Short shows that move you.</Text>
            <Text style={styles.transitBody}>Quick dramas, business tips and more in the free Transit TV app.</Text>
          </View>
          <Text style={styles.transitCta}>Get the app ›</Text>
        </Pressable>
        <Rail
          title="Channels"
          data={others}
          keyOf={(c) => c.id}
          render={(c) => (
            <Card
              title={c.name}
              subtitle={c.genre}
              image={c.thumbnail_url}
              width={Math.round(card * 0.6)}
              ratio={1}
              badge={c.status === "active" && c.mode !== "on_demand" ? "live" : null}
              onPress={() => router.push(`/channel/${c.slug}`)}
            />
          )}
        />
        {rows.map(({ channel, items }) => (
          <Rail
            key={channel.id}
            title={channel.name}
            data={items}
            keyOf={(v) => v.id}
            action={{ label: "See all", onPress: () => router.push(`/channel/${channel.slug}`) }}
            render={(v) => video(v, channel.name)}
          />
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: C.bg },
  transit: {
    marginHorizontal: PAD,
    marginTop: 20,
    padding: 16,
    borderRadius: 10,
    backgroundColor: "#0e1a33",
    borderWidth: 1,
    borderColor: "#f5a524",
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  haggle: { backgroundColor: "#24081a", borderColor: "#ff2ea6", marginTop: 16 },
  transitKicker: { color: "#f5a524", fontSize: 11, fontWeight: "800", letterSpacing: 1 },
  transitTitle: { color: "#fff", fontSize: 17, fontWeight: "800", marginTop: 4 },
  transitBody: { color: "#c9d1e3", fontSize: 13, marginTop: 4 },
  transitCta: { color: "#f5a524", fontSize: 14, fontWeight: "800" },
  bar: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: PAD, paddingVertical: 10 },
  logo: { width: 30, height: 30, borderRadius: 6, backgroundColor: "#fff" },
  word: { color: C.text, fontSize: 18, fontWeight: "900", letterSpacing: 2 },
  onAir: { paddingHorizontal: PAD, paddingTop: 12 },
  nowTitle: { color: C.text, fontSize: 20, fontWeight: "800", marginTop: 4 },
});
