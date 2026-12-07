import React, { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import type { StackScreenProps } from "@react-navigation/stack";
import type { RootStackParamList } from "../navigation/RootNavigator";
import { Paywall } from "../components/Paywall";
import { TVPlayer } from "../components/TVPlayer";
import { YouTubeTVPlayer } from "../components/YouTubeTVPlayer";
import { api } from "../lib/api";
import { COLORS } from "../lib/constants";
import { isPaidPlan, type Channel, type NowPlaying } from "../lib/types";
import { useFireTVSocket } from "../hooks/useFireTVSocket";
import { useAuthStore } from "../store/authStore";

type Props = StackScreenProps<RootStackParamList, "ChannelPlayer">;

interface PinnedProduct {
  title: string;
  price: number;
}

const NOW_PLAYING_POLL_MS = 30000;

export function ChannelPlayerScreen({ route, navigation }: Props) {
  const { channelId, slug } = route.params;
  const socket = useFireTVSocket();
  const plan = useAuthStore((s) => s.user?.plan);
  const [channel, setChannel] = useState<Channel | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [now, setNow] = useState<NowPlaying | null>(null);
  const [product, setProduct] = useState<PinnedProduct | null>(null);
  // Other on-air channels, for up/down channel surfing.
  const lineup = useRef<Channel[]>([]);
  const current = useRef(channelId);
  const [join, setJoin] = useState<{ id: string; at: number } | null>(null);

  useEffect(() => {
    api
      .get<{ channels: Channel[] }>("/api/channels")
      .then((d) => {
        // Anything with a stream or something scheduled right now is surfable.
        lineup.current = (d.channels ?? []).filter((c) => c.hls_output_url || c.current_show);
      })
      .catch(() => undefined);
  }, []);

  // The channel's own 24/7 output stream is what we play — the schedule's
  // "now playing" item is only metadata for the overlay.
  useEffect(() => {
    let cancelled = false;
    setLoaded(false);
    setChannel(null);
    setNow(null);
    setProduct(null);
    api
      .get<{ channel: Channel }>(`/api/channels/slug/${encodeURIComponent(slug)}`)
      .then((d) => {
        if (!cancelled) setChannel(d.channel);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [slug]);

  const refreshNow = useCallback(() => {
    const forChannel = channelId;
    api
      .get<{ item: NowPlaying | null }>(`/api/channels/${forChannel}/now-playing`)
      .then((d) => {
        // Ignore an answer that arrives after the viewer changed channel.
        if (current.current === forChannel) setNow(d.item);
      })
      .catch(() => undefined);
  }, [channelId]);

  useEffect(() => {
    current.current = channelId;
    refreshNow();
    // Guests have no socket, so polling keeps the title current for everyone.
    const timer = setInterval(refreshNow, NOW_PLAYING_POLL_MS);
    return () => clearInterval(timer);
  }, [channelId, refreshNow]);

  // Where to join a YouTube slot. Fixed once per video: the 30-second polls
  // report a later offset each time, and following it would restart the player.
  const youtubeId = now?.youtubeVideoId ?? null;
  const elapsedNow = now?.elapsedSeconds ?? 0;
  useEffect(() => {
    setJoin((j) => (youtubeId ? (j?.id === youtubeId ? j : { id: youtubeId, at: elapsedNow }) : null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [youtubeId]);
  const joinAt = join?.id === youtubeId ? join.at : elapsedNow;

  useEffect(() => {
    if (!socket) return;
    // The playout stream's own updates don't know about YouTube slots (it airs
    // a slate for them), so they must not replace one; the poll handles those.
    const onNow = (p: NowPlaying) => setNow((cur) => (cur?.youtubeVideoId ? cur : p));
    const onPin = (p: PinnedProduct) => setProduct(p);
    const onUnpin = () => setProduct(null);
    socket.emit("join-channel", channelId);
    socket.on("now-playing", onNow);
    socket.on("product-pinned", onPin);
    socket.on("product-unpinned", onUnpin);
    return () => {
      socket.emit("leave-channel", channelId);
      socket.off("now-playing", onNow);
      socket.off("product-pinned", onPin);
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

  // A YouTube slot plays from YouTube, joined where the channel has got to.
  // It needs no stream of our own, so it comes before the off-air check.
  if (channel && now?.youtubeVideoId) {
    return (
      <View style={styles.container}>
        <YouTubeTVPlayer
          youtubeVideoId={now.youtubeVideoId}
          mode="live"
          title={now.title}
          subtitle={channel.name}
          startAt={joinAt}
          hint={"\u25B2 \u25BC  Change channel"}
          onRemoteKey={surf}
          onEnded={refreshNow}
        />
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
        hint={lineup.current.length > 1 ? "\u25B2 \u25BC  Change channel" : undefined}
        onRemoteKey={surf}
        header={
          <View style={styles.chip}>
            {channel.number ? <Text style={styles.chipNumber}>{channel.number}</Text> : null}
            <Text style={styles.chipName}>{channel.name}</Text>
          </View>
        }
      />

      {product && (
        <View style={styles.product}>
          <Text style={styles.productLabel}>FEATURED</Text>
          <Text style={styles.productTitle} numberOfLines={2}>
            {product.title}
          </Text>
          <Text style={styles.productPrice}>${(product.price / 100).toFixed(2)}</Text>
        </View>
      )}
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
});
