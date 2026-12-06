import React from "react";
import { Image, StyleSheet, Text, View } from "react-native";
import LinearGradient from "react-native-linear-gradient";
import { FocusableCard } from "./FocusableCard";
import { COLORS } from "../lib/constants";

interface Props {
  title: string;
  subtitle?: string | null;
  imageUrl?: string | null;
  badge?: "live" | "premium" | null;
  /** Small label in the top-right corner, e.g. a duration or channel number. */
  corner?: string | null;
  width: number;
  height: number;
  onSelect: () => void;
  hasTVPreferredFocus?: boolean;
}

/** Artwork tile with title overlay — used for channels (portrait) and videos (16:9). */
export function MediaCard({
  title,
  subtitle,
  imageUrl,
  badge,
  corner,
  width,
  height,
  onSelect,
  hasTVPreferredFocus,
}: Props) {
  return (
    <FocusableCard
      onSelect={onSelect}
      hasTVPreferredFocus={hasTVPreferredFocus}
      accessibilityLabel={subtitle ? `${title}, ${subtitle}` : title}
      style={{ width, height }}
    >
      {imageUrl ? (
        <Image source={{ uri: imageUrl }} style={StyleSheet.absoluteFill} resizeMode="cover" />
      ) : (
        <View style={[StyleSheet.absoluteFill, styles.placeholder]}>
          <Text style={styles.initial}>{title.trim().charAt(0).toUpperCase()}</Text>
        </View>
      )}
      <LinearGradient
        colors={["transparent", "rgba(10,11,13,0.92)"]}
        style={styles.scrim}
        pointerEvents="none"
      />
      {badge === "live" && (
        <View style={[styles.badge, { backgroundColor: COLORS.live }]}>
          <Text style={styles.badgeText}>ON AIR</Text>
        </View>
      )}
      {badge === "premium" && (
        <View style={[styles.badge, { backgroundColor: COLORS.gold }]}>
          <Text style={[styles.badgeText, { color: COLORS.onAccent }]}>PREMIUM</Text>
        </View>
      )}
      {corner ? (
        <View style={styles.corner}>
          <Text style={styles.cornerText}>{corner}</Text>
        </View>
      ) : null}
      <View style={styles.text}>
        <Text style={styles.title} numberOfLines={2}>
          {title}
        </Text>
        {subtitle ? (
          <Text style={styles.subtitle} numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
    </FocusableCard>
  );
}

const styles = StyleSheet.create({
  placeholder: {
    backgroundColor: COLORS.surface2,
    alignItems: "center",
    justifyContent: "center",
  },
  initial: { color: COLORS.textMuted, fontSize: 72, fontWeight: "800" },
  scrim: { position: "absolute", left: 0, right: 0, bottom: 0, height: "65%" },
  badge: {
    position: "absolute",
    top: 10,
    left: 10,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 2,
  },
  badgeText: { color: COLORS.white, fontSize: 13, fontWeight: "800", letterSpacing: 1 },
  corner: {
    position: "absolute",
    top: 10,
    right: 10,
    backgroundColor: COLORS.scrim,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 2,
  },
  cornerText: { color: COLORS.white, fontSize: 14, fontWeight: "600" },
  text: { position: "absolute", left: 14, right: 14, bottom: 12 },
  title: { color: COLORS.white, fontSize: 20, fontWeight: "700" },
  subtitle: { color: COLORS.textSecondary, fontSize: 16, marginTop: 2 },
});
