import React from "react";
import { Image, StyleSheet, Text, View } from "react-native";
import QRCode from "react-native-qrcode-svg";
import { COLORS, SAFE, TV_PLATFORM } from "../lib/constants";

// Haggle on the TV: scan the code with a phone to buy on the website.

export const SITE_URL = "https://influencetvnetwork.com";
/** Product page link; v/c say which video or channel sold it (for the creator's credit). */
export const productUrl = (id: string, from?: { v?: string | null; c?: string | null }) => {
  const q = [from?.v ? `v=${from.v}` : "", from?.c ? `c=${from.c}` : "", `src=${TV_PLATFORM}`].filter(Boolean).join("&");
  return `${SITE_URL}/shop/product/${id}?${q}`;
};

export interface ShopItem {
  id: string;
  title: string;
  priceCents: number;
  thumbnail?: string | null;
}

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

/** The small corner tag saying there's something to buy. */
export function ShopTag({ count }: { count: number }) {
  return (
    <View style={styles.tag} pointerEvents="none">
      <Text style={styles.tagText}>
        {"🛍"}  Shop this video ({count}) {"  ▼"}
      </Text>
    </View>
  );
}

/** Products with a QR code each, over the right side of the video. */
export function ShopPanel({ items, videoId }: { items: ShopItem[]; videoId?: string }) {
  return (
    <View style={styles.panel} pointerEvents="none">
      <Text style={styles.kicker}>SHOP THIS VIDEO</Text>
      <Text style={styles.help}>Scan with your phone camera to buy.</Text>
      {items.slice(0, 3).map((p) => (
        <View key={p.id} style={styles.row}>
          <View style={styles.qr}>
            <QRCode value={productUrl(p.id, { v: videoId })} size={132} backgroundColor="#fff" color="#000" />
          </View>
          <View style={styles.info}>
            {p.thumbnail ? <Image source={{ uri: p.thumbnail }} style={styles.thumb} resizeMode="cover" /> : null}
            <Text style={styles.title} numberOfLines={2}>
              {p.title}
            </Text>
            <Text style={styles.price}>{money(p.priceCents)}</Text>
          </View>
        </View>
      ))}
      <Text style={styles.hint}>{"▲"}  Hide</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  tag: {
    position: "absolute",
    right: SAFE.x,
    top: SAFE.y,
    backgroundColor: COLORS.accent,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 4,
  },
  tagText: { color: COLORS.onAccent, fontSize: 20, fontWeight: "800" },
  panel: {
    position: "absolute",
    right: 0,
    top: 0,
    bottom: 0,
    width: 560,
    backgroundColor: "rgba(11,11,11,0.94)",
    paddingHorizontal: 36,
    paddingVertical: SAFE.y,
    gap: 18,
  },
  kicker: { color: COLORS.accent, fontSize: 18, fontWeight: "800", letterSpacing: 2 },
  help: { color: COLORS.textSecondary, fontSize: 20 },
  row: { flexDirection: "row", gap: 20, alignItems: "center" },
  qr: { padding: 8, backgroundColor: "#fff", borderRadius: 4 },
  info: { flex: 1, gap: 6 },
  thumb: { width: 72, height: 72, borderRadius: 4, backgroundColor: COLORS.surface3 },
  title: { color: COLORS.white, fontSize: 22, fontWeight: "700" },
  price: { color: COLORS.cyan, fontSize: 22, fontWeight: "800" },
  hint: { color: COLORS.textMuted, fontSize: 18, marginTop: "auto" },
});
