import React, { useEffect, useState } from "react";
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Image } from "expo-image";
import * as WebBrowser from "expo-web-browser";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api } from "@/lib/api";
import { API_URL, SITE_URL } from "@/lib/config";
import { C } from "@/lib/theme";
import { money } from "@/lib/types";

interface Product {
  id: string;
  title: string;
  description: string | null;
  thumbnail_url: string | null;
  image_urls: string[] | null;
  base_price_cents: number;
  compare_at_price_cents: number | null;
  seller_name: string | null;
  kind?: "sold" | "affiliate";
  affiliate_network?: string | null;
}

/**
 * A product opened from a show: slides up over the lower part of the screen
 * while the show keeps playing above it. Only the final buy step opens a page.
 */
export function ProductSheet({
  productId, videoId, channelId, sponsored, onClose,
}: { productId: string | null; videoId?: string | null; channelId?: string | null; sponsored?: boolean; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const [p, setP] = useState<Product | null>(null);
  const [failed, setFailed] = useState(false);
  const [img, setImg] = useState(0);

  useEffect(() => {
    setP(null);
    setFailed(false);
    setImg(0);
    if (!productId) return;
    let off = false;
    api
      .get<{ product: Product }>(`/api/shop/products/${productId}`)
      .then((d) => !off && setP(d.product))
      .catch(() => !off && setFailed(true));
    return () => {
      off = true;
    };
  }, [productId]);

  const q = [videoId ? `v=${videoId}` : "", channelId ? `c=${channelId}` : "", "src=app"].filter(Boolean).join("&");
  const buy = () => {
    if (!p) return;
    const url = p.kind === "affiliate" ? `${API_URL}/api/shop/products/${p.id}/out?${q}` : `${SITE_URL}/shop/product/${p.id}?${q}&buy=1`;
    void WebBrowser.openBrowserAsync(url, { presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET });
  };
  const images = p ? [p.thumbnail_url, ...(p.image_urls ?? [])].filter((u, i, a): u is string => !!u && a.indexOf(u) === i) : [];

  return (
    <Modal visible={!!productId} transparent animationType="slide" onRequestClose={onClose}>
      {/* The top of the screen stays clear so the show is still in view; tap it to close. */}
      <Pressable style={{ flex: 1 }} onPress={onClose} accessibilityLabel="Close product" />
      <View style={[styles.sheet, { paddingBottom: insets.bottom + 12 }]}>
        <View style={styles.head}>
          <Text style={styles.kicker}>{sponsored ? "SPONSORED · " : ""}SHOP WHILE YOU WATCH</Text>
          <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close">
            <Ionicons name="close" size={22} color={C.muted} />
          </Pressable>
        </View>
        {failed ? (
          <Text style={styles.muted}>Couldn’t load this product.</Text>
        ) : !p ? (
          <ActivityIndicator color={C.accent} style={{ marginVertical: 30 }} />
        ) : (
          <ScrollView contentContainerStyle={{ paddingBottom: 8 }}>
            <View style={styles.row}>
              {images[img] ? <Image source={images[img]} style={styles.img} contentFit="contain" /> : null}
              <View style={{ flex: 1 }}>
                <Text style={styles.title} numberOfLines={3}>{p.title}</Text>
                {p.seller_name ? <Text style={styles.muted}>by {p.seller_name}</Text> : null}
                <Text style={styles.price}>
                  {p.kind === "affiliate" && !p.base_price_cents ? `See price at ${p.affiliate_network || "the retailer"}` : money(p.base_price_cents)}
                </Text>
              </View>
            </View>
            {images.length > 1 ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, marginTop: 10 }}>
                {images.map((u, i) => (
                  <Pressable key={u} onPress={() => setImg(i)} style={[styles.thumb, i === img && { borderColor: C.accent }]}>
                    <Image source={u} style={{ width: 48, height: 48 }} contentFit="contain" />
                  </Pressable>
                ))}
              </ScrollView>
            ) : null}
            <Pressable onPress={buy} style={styles.btn} accessibilityRole="button">
              <Text style={styles.btnText}>
                {p.kind === "affiliate" ? `Buy at ${p.affiliate_network || "the retailer"}` : `Buy · ${money(p.base_price_cents)}`}
              </Text>
            </Pressable>
            <Text style={styles.fine}>
              {p.kind === "affiliate"
                ? `Sold and shipped by ${p.affiliate_network || "the retailer"}. Influence TV may earn a commission.`
                : "Secure checkout on Influence TV. Your show keeps playing."}
            </Text>
            {p.description ? <Text style={styles.desc}>{p.description}</Text> : null}
          </ScrollView>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  sheet: {
    maxHeight: "62%", backgroundColor: C.surface, borderTopLeftRadius: 16, borderTopRightRadius: 16,
    paddingHorizontal: 16, paddingTop: 12, borderTopWidth: 1, borderColor: C.border,
  },
  head: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 10 },
  kicker: { color: C.muted, fontSize: 11, fontWeight: "800", letterSpacing: 1 },
  row: { flexDirection: "row", gap: 12, alignItems: "flex-start" },
  img: { width: 110, height: 110, borderRadius: 8, backgroundColor: "#fff" },
  thumb: { borderWidth: 1, borderColor: C.border, borderRadius: 6, backgroundColor: "#fff" },
  title: { color: C.text, fontSize: 16, fontWeight: "800" },
  muted: { color: C.muted, fontSize: 13, marginTop: 2 },
  price: { color: C.cyan, fontSize: 18, fontWeight: "800", marginTop: 8 },
  btn: { marginTop: 14, backgroundColor: C.accent, paddingVertical: 14, alignItems: "center", borderRadius: 8 },
  btnText: { color: "#fff", fontSize: 15, fontWeight: "800" },
  fine: { color: C.muted, fontSize: 11, marginTop: 6, textAlign: "center" },
  desc: { color: C.muted, fontSize: 14, lineHeight: 20, marginTop: 14 },
});
