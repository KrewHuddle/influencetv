import React, { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import type { StackScreenProps } from "@react-navigation/stack";
import type { RootStackParamList } from "../navigation/RootNavigator";
import { Paywall } from "../components/Paywall";
import { TVPlayer } from "../components/TVPlayer";
import { YouTubeTVPlayer } from "../components/YouTubeTVPlayer";
import QRCode from "react-native-qrcode-svg";
import { productUrl, SITE_URL } from "../components/ShopPanel";
import { api } from "../lib/api";
import { COLORS, TV_PLATFORM } from "../lib/constants";
import { isPaidPlan, type Channel, type NowPlaying } from "../lib/types";
import { useFireTVSocket } from "../hooks/useFireTVSocket";
import { useAuthStore } from "../store/authStore";
import { useWatchBeat } from "../lib/watchBeat";

type Props = StackScreenProps<RootStackParamList, "ChannelPlayer">;

interface PinnedProduct {
  productId?: string;
  title: string;
  price: number;
  thumbnail?: string | null;
  /** Set when the product is tagged on the video airing (not pinned by a live host). */
  videoId?: string;
}

const NOW_PLAYING_POLL_MS = 30000;
// Live selling (pinned products, auctions) changes fast, so check more often.
const SHOPPING_POLL_MS = 10000;

interface LiveAuction {
  id: string;
  title: string;
  currentBid: number;
  startingBid: number;
  endsAt: string | null;
  bidUrl: string;
}

export function ChannelPlayerScreen({ route, navigation }: Props) {
  const { channelId, slug } = route.params;
  const socket = useFireTVSocket();
  const plan = useAuthStore((s) => s.user?.plan);
  const [channel, setChannel] = useState<Channel | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [now, setNow] = useState<NowPlaying | null>(null);
  const [product, setProduct] = useState<PinnedProduct | null>(null);
  const [giving, setGiving] = useState(false);
  const [auction, setAuction] = useState<LiveAuction | null>(null);
  const markPlaying = useWatchBeat({ kind: "live", channelId });
  // Other on-air channels, for up/down channel surfing.
  const lineup = useRef<Channel[]>([]);

  useEffect(() => {
    api
      .get<{ channels: Channel[] }>("/api/channels?live=true")
      .then((d) => {
        // Channels with something on: a stream, or a playlist / scheduled titles.
        lineup.current = (d.channels ?? []).filter(
          (c) => !c.is_feed && c.mode !== "on_demand" && (c.hls_output_url || c.mode === "playlist")
        );
      })
      .catch(() => undefined);
  }, []);

  // What plays: the scheduled YouTube title or playlist file when there is
  // one (joined at the right moment, like the website), else the channel's
  // own 24/7 stream.
  useEffect(() => {
    let cancelled = false;
    setLoaded(false);
    setChannel(null);
    setNow(null);
    setProduct(null);
    setGiving(false);
    setAuction(null);
    api
      .get<{ ready: boolean }>(`/api/giving/${encodeURIComponent(slug)}`)
      .then((g) => {
        if (!cancelled) setGiving(Boolean(g?.ready));
      })
      .catch(() => undefined);
    api
      .get<{ channel: Channel }>(`/api/channels/slug/${encodeURIComponent(slug)}`)
      .then((d) => {
        if (cancelled) return;
        // Transit TV is a feed of short videos, not a stream.
        if (d.channel?.is_feed) navigation.replace("Transit", { slug: d.channel.slug });
        else setChannel(d.channel);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [slug, navigation]);

  // Ad break counter ("Ad 1 of 3 · 0:45"). The stream runs about 10 seconds
  // behind the channel's clock.
  const [adBreak, setAdBreak] = useState<{ endTime: string; pod: NonNullable<NowPlaying["pod"]> } | null>(null);
  const [clockNow, setClockNow] = useState(Date.now());
  useEffect(() => {
    if (now?.adBreak && now.pod?.length && now.endTime) setAdBreak({ endTime: now.endTime, pod: now.pod });
  }, [now]);
  useEffect(() => {
    if (!adBreak) return;
    const t = setInterval(() => {
      setClockNow(Date.now());
      if (Date.now() - 10_000 > Date.parse(adBreak.endTime)) setAdBreak(null);
    }, 1000);
    return () => clearInterval(t);
  }, [adBreak]);
  // Auction countdown.
  useEffect(() => {
    if (!auction?.endsAt) return;
    const t = setInterval(() => setClockNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [auction?.endsAt]);
  const adLabel = (() => {
    if (!adBreak) return null;
    const t = clockNow - 10_000;
    const end = Date.parse(adBreak.endTime);
    if (t < Date.parse(adBreak.pod[0].startsAt) || t >= end) return null;
    const left = Math.max(0, Math.ceil((end - t) / 1000));
    const clock = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
    const ads = adBreak.pod.filter((p) => p.kind === "ad");
    const cur = [...adBreak.pod].reverse().find((p) => Date.parse(p.startsAt) <= t);
    return cur?.kind === "ad" ? `Ad ${ads.indexOf(cur) + 1} of ${ads.length} · ${clock}` : `Back in ${clock}`;
  })();

  // Products tagged on what is airing now, when no live host has pinned one.
  const [tagged, setTagged] = useState<PinnedProduct | null>(null);
  useEffect(() => {
    let cancelled = false;
    const load = () =>
      api
        .get<{
          videoId: string | null;
          products: Array<{ product_id: string; title: string; base_price_cents: number }>;
          pinned?: PinnedProduct | null;
          auction?: LiveAuction | null;
        }>(`/api/channels/${channelId}/now-shopping`)
        .then((d) => {
          if (cancelled) return;
          // A live host's pin wins over what's tagged on the video airing.
          const p = d.videoId ? d.products[0] : undefined;
          setTagged(
            d.pinned
              ? { productId: d.pinned.productId, title: d.pinned.title, price: d.pinned.price, thumbnail: d.pinned.thumbnail }
              : p
                ? { productId: p.product_id, title: p.title, price: p.base_price_cents, videoId: d.videoId! }
                : null
          );
          setAuction(d.auction ?? null);
        })
        .catch(() => undefined);
    void load();
    const timer = setInterval(load, SHOPPING_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [channelId]);

  const [tick, setTick] = useState(0);
  useEffect(() => {
    let cancelled = false;
    const fetchNow = () =>
      api
        .get<{ item: NowPlaying | null }>(`/api/channels/${channelId}/now-playing`)
        .then((d) => {
          if (!cancelled) setNow(d.item);
        })
        .catch(() => undefined);
    void fetchNow();
    // Guests have no socket, so polling keeps the title current for everyone.
    const timer = setInterval(fetchNow, NOW_PLAYING_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [channelId, tick]);

  // Check again right when the current programme ends.
  useEffect(() => {
    const left = now?.remainingSeconds;
    if (left == null || left > NOW_PLAYING_POLL_MS / 1000) return;
    const t = setTimeout(() => setTick((n) => n + 1), (left + 1) * 1000);
    return () => clearTimeout(t);
  }, [now]);

  // Join each programme once: later polls report a later offset, and
  // following them would restart the player.
  const programme = now ? (now.key ?? now.youtubeVideoId ?? now.hlsUrl ?? now.title) : "";
  const joined = useRef({ key: "", at: 0 });
  if (joined.current.key !== programme) joined.current = { key: programme, at: now?.elapsedSeconds ?? 0 };

  useEffect(() => {
    if (!socket) return;
    // The stream's own title (filler during a YouTube slot) is not what
    // this screen plays, so it only updates the title when nothing is
    // scheduled.
    const onNow = (p: NowPlaying) => setNow((cur) => (cur?.youtubeVideoId || cur?.hlsUrl ? cur : p));
    const onPin = (p: PinnedProduct) => setProduct(p);
    const onAdBreak = (p: { endTime: string; pod?: NonNullable<NowPlaying["pod"]> }) => {
      if (p.pod?.length) setAdBreak({ endTime: p.endTime, pod: p.pod });
    };
    socket.on("ad-break", onAdBreak);
    const onUnpin = () => setProduct(null);
    socket.emit("join-channel", channelId);
    socket.on("now-playing", onNow);
    socket.on("product-pinned", onPin);
    socket.on("product-unpinned", onUnpin);
    return () => {
      socket.emit("leave-channel", channelId);
      socket.off("now-playing", onNow);
      socket.off("product-pinned", onPin);
      socket.off("ad-break", onAdBreak);
      socket.off("product-unpinned", onUnpin);
    };
  }, [socket, channelId]);

  const surf = useCallback(
    (key: string) => {
      if (key !== "up" && key !== "down") return false;
      const list = lineup.current;
      if (list.length < 2) return false;
      const at = list.findIndex((c) => c.id === channelId);
      const step = key === "up" ? 1 : -1;
      const next = list[(Math.max(at, 0) + step + list.length) % list.length];
      navigation.setParams({ channelId: next.id, slug: next.slug });
      return true;
    },
    [channelId, navigation]
  );

  if (!loaded) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={COLORS.accent} size="large" />
      </View>
    );
  }

  if (channel?.requires_premium && !isPaidPlan(plan)) return <Paywall what="channel" />;

  const shown = product ?? tagged;
  const auctionLeft = auction?.endsAt ? Math.max(0, Math.ceil((Date.parse(auction.endsAt) - clockNow) / 1000)) : null;
  const pinned = auction ? (
        <View style={styles.product}>
          <Text style={[styles.productLabel, styles.auctionLabel]}>LIVE AUCTION</Text>
          <Text style={styles.productTitle} numberOfLines={2}>
            {auction.title}
          </Text>
          <Text style={styles.productPrice}>
            {auction.currentBid ? `Now $${(auction.currentBid / 100).toFixed(2)}` : `Starts at $${(auction.startingBid / 100).toFixed(2)}`}
          </Text>
          {auctionLeft != null ? (
            <Text style={styles.productScan}>
              {auctionLeft > 0 ? `${Math.floor(auctionLeft / 60)}:${String(auctionLeft % 60).padStart(2, "0")} left` : "Ending\u2026"}
            </Text>
          ) : null}
          <View style={styles.productQr}>
            <QRCode value={auction.bidUrl.replace("src=tv", `src=${TV_PLATFORM}`)} size={120} backgroundColor="#fff" color="#000" />
            <Text style={styles.productScan}>Scan to bid on your phone</Text>
          </View>
        </View>
  ) : shown ? (
        <View style={styles.product}>
          <Text style={styles.productLabel}>{shown.videoId ? "SHOP THIS SHOW" : "FEATURED"}</Text>
          <Text style={styles.productTitle} numberOfLines={2}>
            {shown.title}
          </Text>
          <Text style={styles.productPrice}>${(shown.price / 100).toFixed(2)}</Text>
          {shown.productId ? (
            <View style={styles.productQr}>
              <QRCode value={productUrl(shown.productId, { v: shown.videoId, c: channelId })} size={120} backgroundColor="#fff" color="#000" />
              <Text style={styles.productScan}>Scan to buy</Text>
            </View>
          ) : null}
        </View>
  ) : null;

  const counter = adLabel ? (
    <View style={styles.adCounter} pointerEvents="none">
      <Text style={styles.adCounterText}>{adLabel}</Text>
    </View>
  ) : null;

  // Church and ministry channels that take gifts: scan to give on a phone.
  const giveTag = giving && channel ? (
    <View style={styles.give} pointerEvents="none">
      <QRCode value={`${SITE_URL}/give/${channel.slug}?src=${TV_PLATFORM}`} size={110} backgroundColor="#fff" color="#000" />
      <View style={styles.giveText}>
        <Text style={styles.productLabel}>SCAN TO GIVE</Text>
        <Text style={styles.productScan} numberOfLines={2}>Support {channel.name}</Text>
      </View>
    </View>
  ) : null;

  const header = channel ? (
    <View style={styles.chip}>
      {channel.number ? <Text style={styles.chipNumber}>{channel.number}</Text> : null}
      <Text style={styles.chipName}>{channel.name}</Text>
    </View>
  ) : null;
  const surfHint = lineup.current.length > 1 ? "\u25B2 \u25BC  Change channel" : undefined;

  if (channel && now?.youtubeVideoId) {
    return (
      <View style={styles.container}>
        <YouTubeTVPlayer
          key={programme}
          youtubeVideoId={now.youtubeVideoId}
          mode="live"
          title={now.title}
          subtitle={channel.name}
          startAt={joined.current.at}
          hint={surfHint}
          onRemoteKey={surf}
          onProgress={() => markPlaying()}
          onEnded={() => setTick((n) => n + 1)}
        />
        {pinned}
        {giveTag}
        {counter}
      </View>
    );
  }

  if (channel && now?.hlsUrl) {
    return (
      <View style={styles.container}>
        <TVPlayer
          key={programme}
          hlsUrl={now.hlsUrl}
          mode="vod"
          title={now.title}
          subtitle={channel.name}
          startAt={joined.current.at}
          hint={surfHint}
          onRemoteKey={surf}
          onPlaybackTick={() => markPlaying()}
          onEnded={() => setTick((n) => n + 1)}
          header={header}
        />
        {pinned}
        {giveTag}
        {counter}
      </View>
    );
  }

  if (!channel?.hls_output_url || channel.status !== "active") {
    return (
      <View style={styles.center}>
        <Text style={styles.offTitle}>{channel?.name ?? "Channel unavailable"}</Text>
        <Text style={styles.offText}>
          {channel ? "This channel is off air right now." : "We couldn\u2019t load this channel."}
        </Text>
        <Text style={styles.offHint}>Press Back to return.</Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <TVPlayer
        hlsUrl={channel.hls_output_url}
        mode="live"
        title={now?.title ?? channel.current_show ?? channel.name}
        subtitle={channel.name}
        hint={surfHint}
        onRemoteKey={surf}
        onPlaybackTick={() => markPlaying()}
        header={header}
      />

      {pinned}
        {giveTag}
        {counter}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#000" },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.black,
    gap: 10,
  },
  offTitle: { color: COLORS.white, fontSize: 40, fontWeight: "800" },
  offText: { color: COLORS.textSecondary, fontSize: 24 },
  offHint: { color: COLORS.textMuted, fontSize: 20, marginTop: 12 },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: COLORS.scrim,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 4,
  },
  chipNumber: { color: COLORS.accent, fontSize: 26, fontWeight: "800" },
  chipName: { color: COLORS.white, fontSize: 22, fontWeight: "700" },
  product: {
    position: "absolute",
    top: 36,
    right: 64,
    width: 320,
    backgroundColor: COLORS.surface1,
    padding: 18,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  productLabel: { color: COLORS.textMuted, fontSize: 13, fontWeight: "800", letterSpacing: 2 },
  productTitle: { color: COLORS.white, fontSize: 22, marginTop: 4 },
  productPrice: { color: COLORS.accent, fontSize: 24, fontWeight: "700", marginTop: 4 },
  adCounter: { position: "absolute", top: 40, right: 48, backgroundColor: "rgba(0,0,0,0.8)", paddingHorizontal: 16, paddingVertical: 8 },
  adCounterText: { color: "#fff", fontSize: 22, fontWeight: "700" },
  give: {
    position: "absolute",
    right: 48,
    bottom: 48,
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    padding: 12,
    backgroundColor: "rgba(0,0,0,0.85)",
  },
  giveText: { maxWidth: 220, gap: 4 },
  productQr: { marginTop: 12, alignItems: "flex-start", gap: 6 },
  productScan: { color: COLORS.textSecondary, fontSize: 16 },
  auctionLabel: { color: COLORS.accent },
});
