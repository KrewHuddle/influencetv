import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Image } from "expo-image";
import * as WebBrowser from "expo-web-browser";
import Ionicons from "@expo/vector-icons/Ionicons";
import { C } from "@/lib/theme";
import { money } from "@/lib/types";
import { cardUrl, recordCardClick, type Moment } from "@/lib/productCards";

/** A small product card over the player; the show keeps playing underneath. */
export function MomentCard({
  card, videoId, channelId, onClose,
}: { card: Moment; videoId?: string | null; channelId?: string | null; onClose: () => void }) {
  const open = () => {
    recordCardClick(card);
    void WebBrowser.openBrowserAsync(cardUrl(card, { videoId, channelId }));
  };
  return (
    <View style={styles.card} pointerEvents="box-none">
      <Pressable style={styles.row} onPress={open} accessibilityRole="button" accessibilityLabel={`Shop ${card.title}`}>
        {card.thumbnailUrl ? <Image source={card.thumbnailUrl} style={styles.img} contentFit="contain" /> : null}
        <View style={{ flex: 1 }}>
          {card.sponsored ? <Text style={styles.kicker}>SPONSORED</Text> : null}
          <Text style={styles.title} numberOfLines={1}>{card.title}</Text>
          <Text style={styles.cta}>
            {card.kind === "affiliate" ? `Buy at ${card.retailer || "store"} ›` : `${money(card.priceCents)} · Buy ›`}
          </Text>
        </View>
      </Pressable>
      <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close" style={styles.close}>
        <Ionicons name="close" size={16} color={C.muted} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    position: "absolute", left: 8, bottom: 8, maxWidth: 280, flexDirection: "row", alignItems: "center",
    backgroundColor: "rgba(10,10,12,0.88)", borderWidth: 1, borderColor: "rgba(255,255,255,0.15)", padding: 6, borderRadius: 8,
  },
  row: { flexDirection: "row", alignItems: "center", gap: 8, flexShrink: 1 },
  img: { width: 40, height: 40, borderRadius: 4, backgroundColor: "#fff" },
  kicker: { color: C.muted, fontSize: 9, fontWeight: "800", letterSpacing: 1 },
  title: { color: C.text, fontSize: 13, fontWeight: "700" },
  cta: { color: C.cyan, fontSize: 12, fontWeight: "800", marginTop: 1 },
  close: { paddingLeft: 6, alignSelf: "flex-start" },
});
