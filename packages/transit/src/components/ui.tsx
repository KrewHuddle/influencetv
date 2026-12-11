import React, { type ReactNode } from "react";
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View, type StyleProp, type TextStyle, type ViewStyle } from "react-native";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import Ionicons from "@expo/vector-icons/Ionicons";
import { C, CATEGORY, F, PAD, R, type Category } from "@/lib/theme";

export function T({ style, children, lines }: { style?: StyleProp<TextStyle>; children: ReactNode; lines?: number }) {
  return (
    <Text style={[styles.body, style]} numberOfLines={lines}>
      {children}
    </Text>
  );
}

/** Amber is the go signal: one primary button per screen. */
export function Button({
  label,
  onPress,
  kind = "primary",
  icon,
  disabled,
  busy,
  style,
}: {
  label: string;
  onPress: () => void;
  kind?: "primary" | "quiet" | "teal";
  icon?: keyof typeof Ionicons.glyphMap;
  disabled?: boolean;
  busy?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const bg = kind === "primary" ? C.amber : kind === "teal" ? C.teal : C.raised;
  const fg = kind === "quiet" ? C.ink : C.onAmber;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || busy}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [
        styles.btn,
        { backgroundColor: bg, opacity: disabled ? 0.45 : pressed ? 0.85 : 1 },
        kind === "quiet" && { borderWidth: 1, borderColor: C.line },
        style,
      ]}
    >
      {busy ? <ActivityIndicator color={fg} /> : icon ? <Ionicons name={icon} size={18} color={fg} /> : null}
      <Text style={[styles.btnText, { color: fg }]}>{label}</Text>
    </Pressable>
  );
}

export function Tag({ category }: { category: Category }) {
  const c = CATEGORY[category];
  return (
    <View style={[styles.tag, { borderColor: c.color }]}>
      <Text style={[styles.tagText, { color: c.color }]}>{c.name.toUpperCase()}</Text>
    </View>
  );
}

/** A coin: an amber disc with the route T. */
export function Coin({ size = 16 }: { size?: number }) {
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: C.amber, alignItems: "center", justifyContent: "center" }}>
      <Text style={{ color: C.onAmber, fontFamily: F.display, fontSize: size * 0.62, lineHeight: size * 0.8 }}>T</Text>
    </View>
  );
}

export function CoinCount({ coins, style }: { coins: number; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[styles.coinChip, style]}>
      <Coin size={16} />
      <Text style={styles.coinText}>{coins.toLocaleString()}</Text>
    </View>
  );
}

/** 2:3 poster for a show. */
export function Poster({
  title,
  image,
  width,
  subtitle,
  category,
  progress,
  onPress,
}: {
  title: string;
  image?: string | null;
  width: number;
  subtitle?: string | null;
  category?: Category;
  progress?: number;
  onPress: () => void;
}) {
  const height = Math.round((width * 3) / 2);
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [{ width, opacity: pressed ? 0.75 : 1 }]} accessibilityRole="button" accessibilityLabel={title}>
      <View style={[styles.poster, { width, height }]}>
        {image ? (
          <Image source={image} style={StyleSheet.absoluteFill} contentFit="cover" transition={150} />
        ) : (
          <View style={[StyleSheet.absoluteFill, styles.posterEmpty]}>
            <Text style={styles.initial}>{title.trim().charAt(0).toUpperCase()}</Text>
          </View>
        )}
        {progress != null && progress > 0 ? (
          <View style={styles.track}>
            <View style={[styles.fill, { width: `${Math.min(100, progress * 100)}%` }]} />
          </View>
        ) : null}
      </View>
      {category ? <View style={{ marginTop: 8 }}><Tag category={category} /></View> : null}
      <Text style={styles.posterTitle} numberOfLines={2}>
        {title}
      </Text>
      {subtitle ? (
        <Text style={styles.posterSub} numberOfLines={1}>
          {subtitle}
        </Text>
      ) : null}
    </Pressable>
  );
}

export function Shelf<T>({ title, data, render, keyOf }: { title: string; data: T[]; render: (item: T) => ReactNode; keyOf: (item: T) => string }) {
  if (!data.length) return null;
  return (
    <View style={{ marginTop: 24 }}>
      <Text style={styles.overline}>{title.toUpperCase()}</Text>
      <FlatList
        horizontal
        data={data}
        keyExtractor={keyOf}
        renderItem={({ item }) => <>{render(item)}</>}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: PAD, gap: 12 }}
      />
    </View>
  );
}

export function Scrim({ style }: { style?: StyleProp<ViewStyle> }) {
  return <LinearGradient colors={["transparent", "rgba(11,16,32,0.55)", "rgba(11,16,32,0.92)"]} style={[StyleSheet.absoluteFill, style]} />;
}

export function Loading() {
  return (
    <View style={styles.center}>
      <ActivityIndicator color={C.amber} />
    </View>
  );
}

export function Message({ title, body, action }: { title: string; body: string; action?: ReactNode }) {
  return (
    <View style={[styles.center, { padding: 32 }]}>
      <Text style={styles.h2}>{title}</Text>
      <Text style={[styles.body, { color: C.muted, textAlign: "center", marginTop: 8 }]}>{body}</Text>
      {action ? <View style={{ marginTop: 20 }}>{action}</View> : null}
    </View>
  );
}

export const text = StyleSheet.create({
  hero: { fontFamily: F.display, fontSize: 32, lineHeight: 36, color: C.ink },
  title: { fontFamily: F.title, fontSize: 24, lineHeight: 30, color: C.ink },
  heading: { fontFamily: F.title, fontSize: 18, lineHeight: 24, color: C.ink },
  body: { fontFamily: F.body, fontSize: 16, lineHeight: 24, color: C.ink },
  muted: { fontFamily: F.body, fontSize: 14, lineHeight: 20, color: C.muted },
  caption: { fontFamily: F.medium, fontSize: 13, lineHeight: 18, color: C.muted },
  overline: { fontFamily: F.bold, fontSize: 11, lineHeight: 16, letterSpacing: 0.9, color: C.muted },
});

const styles = StyleSheet.create({
  body: text.body,
  h2: text.title,
  overline: { ...text.overline, paddingHorizontal: PAD, marginBottom: 10 },
  btn: { minHeight: 48, borderRadius: R.pill, paddingHorizontal: 22, flexDirection: "row", gap: 8, alignItems: "center", justifyContent: "center" },
  btnText: { fontFamily: F.bold, fontSize: 16 },
  tag: { alignSelf: "flex-start", borderWidth: 1, borderRadius: R.sm, paddingHorizontal: 6, paddingVertical: 1 },
  tagText: { fontFamily: F.bold, fontSize: 10, letterSpacing: 0.6 },
  coinChip: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: C.raised, borderRadius: R.pill, paddingHorizontal: 10, paddingVertical: 6, borderWidth: 1, borderColor: C.line },
  coinText: { fontFamily: F.bold, fontSize: 14, color: C.ink },
  poster: { borderRadius: R.md, overflow: "hidden", backgroundColor: C.raised },
  posterEmpty: { alignItems: "center", justifyContent: "center", backgroundColor: C.raised },
  initial: { fontFamily: F.display, fontSize: 40, color: C.amber },
  posterTitle: { fontFamily: F.strong, fontSize: 14, lineHeight: 19, color: C.ink, marginTop: 6 },
  posterSub: { fontFamily: F.medium, fontSize: 12, color: C.muted, marginTop: 2 },
  track: { position: "absolute", left: 0, right: 0, bottom: 0, height: 4, backgroundColor: "rgba(244,241,234,0.25)" },
  fill: { height: 4, backgroundColor: C.amber },
  center: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: C.bg },
});
