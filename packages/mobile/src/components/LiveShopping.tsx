import React, { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Image, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { router } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/store/auth";
import { SITE_URL } from "@/lib/config";
import { C, PAD } from "@/lib/theme";
import type { Moment } from "@/lib/productCards";

/**
 * Live selling on a channel: bid in a live auction, enter a giveaway, or buy a
 * pinned / flash-sale product. Bids and entries happen right here; buying and
 * adding a card open the website (physical goods only — digital items are
 * sold on the website, not in the app).
 */
interface Active {
  auction: {
    id: string;
    title: string;
    image?: string | null;
    startingBid: number;
    increment: number;
    digital?: boolean;
  } | null;
  live: {
    currentBid?: number | null;
    currentWinner?: string | null;
    currentWinnerId?: string | null;
    endsAt?: number | null;
    bidCount?: number;
    status?: string;
    shippingNote?: string | null;
    suddenDeath?: boolean;
  } | null;
}
interface Shopping {
  pinned?: { productId: string; title: string; price: number; thumbnail?: string | null } | null;
  flash?: { productId: string; title: string; priceCents: number; endsAt: string } | null;
  auction?: { id: string } | null;
  /** A product card for what's airing (set by hand or automatic), shown over the player. */
  card?: Moment | null;
  videoId?: string | null;
}
interface Giveaway {
  giveawayId: string;
  title: string;
  endsAt: number;
  entries: number;
  entered?: boolean;
}

const money = (c: number) => `$${(c / 100).toFixed(2)}`;
const clock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

const WHY: Record<string, string> = {
  TOO_LOW: "Someone bid higher first. Try the new amount.",
  SELF_BID: "You're already the top bidder.",
  AUCTION_ENDED: "This auction just ended.",
};

export function LiveShopping({ channelId, slug, onCard }: { channelId: string; slug: string; onCard?: (card: Moment | null, videoId: string | null) => void }) {
  const user = useAuth((s) => s.user);
  const [shop, setShop] = useState<Shopping | null>(null);
  const [active, setActive] = useState<Active | null>(null);
  const [give, setGive] = useState<Giveaway | null>(null);
  const [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [maxBid, setMaxBid] = useState("");
  const auctionId = useRef<string | null>(null);

  const loadShop = useCallback(async () => {
    const [s, g] = await Promise.all([
      api.get<Shopping>(`/api/channels/${channelId}/now-shopping`).catch(() => null),
      api.get<{ giveaway: Giveaway | null }>(`/api/channels/${channelId}/giveaway`).catch(() => null),
    ]);
    setShop(s);
    setGive(g?.giveaway ?? null);
    onCard?.(s && !s.auction && !s.pinned && !s.flash ? s.card ?? null : null, s?.videoId ?? null);
    auctionId.current = s?.auction?.id ?? null;
    if (!s?.auction) setActive(null);
  }, [channelId, onCard]);

  const loadAuction = useCallback(async () => {
    if (!auctionId.current) return;
    const a = await api.get<Active>(`/api/channels/${channelId}/haggle/active`).catch(() => null);
    setActive(a?.auction ? a : null);
  }, [channelId]);

  // What's for sale changes every few seconds in a show; bids change faster.
  useEffect(() => {
    void loadShop().then(loadAuction);
    const slow = setInterval(() => void loadShop(), 8000);
    const fast = setInterval(() => void loadAuction(), 2000);
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      clearInterval(slow);
      clearInterval(fast);
      clearInterval(tick);
    };
  }, [loadShop, loadAuction]);

  const openSite = (path: string) => void WebBrowser.openBrowserAsync(`${SITE_URL}${path}`);

  const handleError = (err: unknown) => {
    if (err instanceof ApiError && err.status === 402) {
      Alert.alert("Add a card to bid", "Winning bids are charged to your saved card. Add one on the website, then come back.", [
        { text: "Not now", style: "cancel" },
        { text: "Add a card", onPress: () => openSite("/account/payment") },
      ]);
      return;
    }
    if (err instanceof ApiError && err.status === 428) {
      Alert.alert("Add a shipping address", "The seller ships this to you. Add your address on the website, then come back.", [
        { text: "Not now", style: "cancel" },
        { text: "Add address", onPress: () => openSite("/account/payment#shipping") },
      ]);
      return;
    }
    setNote(err instanceof Error ? err.message : "That didn't work. Try again.");
  };

  const needSignIn = () => {
    Alert.alert("Sign in first", "Sign in to bid and enter giveaways.", [
      { text: "Not now", style: "cancel" },
      { text: "Sign in", onPress: () => router.push("/account") },
    ]);
  };

  const a = active?.auction ?? null;
  const live = active?.live ?? null;
  const current = live?.currentBid || null;
  const nextBid = a ? (current ? current + a.increment : a.startingBid) : 0;
  const left = live?.endsAt ? live.endsAt - now : 0;
  const leading = Boolean(user && live?.currentWinnerId === user.id);

  const bid = async (amountCents: number, max?: number) => {
    if (!a) return;
    if (!user) return needSignIn();
    setBusy(true);
    setNote(null);
    try {
      // A max bid: we bid for them, one step at a time, up to their max.
      const r = max
        ? await api.post<{ result?: { accepted?: boolean; reason?: string } }>(`/api/haggle/auctions/${a.id}/proxy-bid`, { maxAmountCents: max })
        : await api.post<{ result?: { accepted?: boolean; reason?: string } }>(`/api/haggle/auctions/${a.id}/bid`, { amountCents });
      if (r.result && r.result.accepted === false) setNote(WHY[r.result.reason ?? ""] ?? "Someone bid first. Try again.");
      else setNote(max ? `Max bid set: we'll bid for you up to ${money(max)}.` : `You bid ${money(amountCents)}.`);
      setMaxBid("");
      void loadAuction();
    } catch (err) {
      handleError(err);
    } finally {
      setBusy(false);
    }
  };

  const setMax = () => {
    const cents = Math.round(Number(maxBid.replace(/[^0-9.]/g, "")) * 100);
    if (!cents || cents < nextBid) {
      setNote(`Your max must be at least ${money(nextBid)}.`);
      return;
    }
    void bid(nextBid, cents);
  };

  const enter = async () => {
    if (!give) return;
    if (!user) return needSignIn();
    setBusy(true);
    setNote(null);
    try {
      const r = await api.post<{ entries: number }>(`/api/giveaways/${give.giveawayId}/enter`);
      setGive({ ...give, entered: true, entries: r.entries });
    } catch (err) {
      handleError(err);
    } finally {
      setBusy(false);
    }
  };

  const buy = shop?.flash
    ? { id: shop.flash.productId, title: shop.flash.title, price: shop.flash.priceCents, flashLeft: Date.parse(shop.flash.endsAt) - now }
    : shop?.pinned
      ? { id: shop.pinned.productId, title: shop.pinned.title, price: shop.pinned.price, flashLeft: 0 }
      : null;

  if (!a && !give && !buy) return null;

  return (
    <View style={styles.wrap}>
      {a ? (
        <View style={[styles.card, { borderColor: C.accent }]}>
          <View style={styles.row}>
            {a.image ? <Image source={{ uri: a.image }} style={styles.thumb} /> : null}
            <View style={{ flex: 1 }}>
              <Text style={[styles.kicker, { color: C.accent }]}>
                LIVE AUCTION · {left > 0 ? clock(left) : "Closing…"}
              </Text>
              <Text style={styles.title} numberOfLines={2}>
                {a.title}
              </Text>
              {live?.suddenDeath ? <Text style={styles.small}>💀 Sudden death · no extra time</Text> : null}
              {live?.shippingNote ? <Text style={styles.small}>{live.shippingNote}</Text> : null}
            </View>
          </View>
          <Text style={styles.price}>
            {current ? `${money(current)}` : `Starts at ${money(a.startingBid)}`}
            {live?.currentWinner ? <Text style={styles.small}>{leading ? "  · You're winning" : `  · ${live.currentWinner}`}</Text> : null}
          </Text>
          {a.digital ? (
            <Pressable style={[styles.btn, { backgroundColor: C.surface3 }]} onPress={() => openSite(`/live/${slug}`)}>
              <Text style={styles.btnText}>Bid on influencetvnetwork.com</Text>
            </Pressable>
          ) : left > 0 ? (
            <>
              <Pressable
                accessibilityRole="button"
                disabled={busy || leading}
                onPress={() => void bid(nextBid)}
                style={({ pressed }) => [styles.btn, { backgroundColor: C.accent, opacity: busy || leading ? 0.5 : pressed ? 0.8 : 1 }]}
              >
                <Text style={styles.btnText}>{leading ? "You're the top bidder" : `Bid ${money(nextBid)}`}</Text>
              </Pressable>
              <View style={[styles.row, { marginTop: 8 }]}>
                <TextInput
                  value={maxBid}
                  onChangeText={setMaxBid}
                  placeholder="Max bid $"
                  placeholderTextColor={C.faint}
                  keyboardType="decimal-pad"
                  accessibilityLabel="Highest you'll pay"
                  style={styles.input}
                />
                <Pressable
                  accessibilityRole="button"
                  disabled={busy || !maxBid}
                  onPress={setMax}
                  style={[styles.btnSmall, { opacity: busy || !maxBid ? 0.5 : 1 }]}
                >
                  <Text style={styles.btnText}>Set max</Text>
                </Pressable>
              </View>
              <Text style={styles.small}>Winning bids are charged to your saved card with shipping.</Text>
            </>
          ) : null}
        </View>
      ) : null}

      {give ? (
        <View style={[styles.card, { borderColor: C.cyan }]}>
          <Text style={[styles.kicker, { color: C.cyan }]}>
            GIVEAWAY · {give.endsAt - now > 0 ? clock(give.endsAt - now) : "Picking a winner…"}
          </Text>
          <Text style={styles.title}>{give.title}</Text>
          <Text style={styles.small}>{give.entries} entered · free to enter</Text>
          {give.entered ? (
            <Text style={[styles.small, { color: C.cyan, fontWeight: "700", marginTop: 8 }]}>You&apos;re in. Good luck!</Text>
          ) : (
            <Pressable
              accessibilityRole="button"
              disabled={busy || give.endsAt - now <= 0}
              onPress={() => void enter()}
              style={[styles.btn, { backgroundColor: C.cyan, opacity: busy ? 0.5 : 1 }]}
            >
              <Text style={[styles.btnText, { color: "#000" }]}>Enter giveaway</Text>
            </Pressable>
          )}
        </View>
      ) : null}

      {buy ? (
        <View style={styles.card}>
          <Text style={[styles.kicker, { color: buy.flashLeft > 0 ? C.accent : C.cyan }]}>
            {buy.flashLeft > 0 ? `⚡ FLASH SALE · ${clock(buy.flashLeft)}` : "ON SCREEN NOW"}
          </Text>
          <Text style={styles.title}>{buy.title}</Text>
          <Text style={styles.price}>{money(buy.price)}</Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => openSite(`/shop/product/${buy.id}?c=${channelId}&src=app`)}
            style={[styles.btn, { backgroundColor: C.surface3 }]}
          >
            <Text style={styles.btnText}>Buy on influencetvnetwork.com</Text>
          </Pressable>
        </View>
      ) : null}

      {note ? <Text style={styles.note}>{note}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingHorizontal: PAD, paddingTop: PAD, gap: 12 },
  card: { borderWidth: 1, borderColor: C.border, backgroundColor: C.surface, padding: 14 },
  row: { flexDirection: "row", alignItems: "center", gap: 10 },
  thumb: { width: 56, height: 56, backgroundColor: C.surface2 },
  kicker: { fontSize: 11, fontWeight: "800", letterSpacing: 1 },
  title: { color: C.text, fontSize: 16, fontWeight: "700", marginTop: 2 },
  small: { color: C.muted, fontSize: 12, marginTop: 2 },
  price: { color: C.cyan, fontSize: 22, fontWeight: "800", marginTop: 8 },
  btn: { marginTop: 10, paddingVertical: 12, alignItems: "center" },
  btnSmall: { backgroundColor: C.surface3, paddingVertical: 10, paddingHorizontal: 14 },
  btnText: { color: "#fff", fontSize: 14, fontWeight: "800" },
  input: { flex: 1, backgroundColor: C.surface2, color: C.text, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15 },
  note: { color: C.muted, fontSize: 13 },
});
