import React, { type ReactNode } from "react";
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { C, PAD } from "@/lib/theme";

/** Artwork tile with title below: videos (16:9), shows and channels (2:3 or square). */
export function Card({
  title,
  subtitle,
  image,
  width,
  ratio = 16 / 9,
  badge,
  corner,
  progress,
  onPress,
}: {
  title: string;
  subtitle?: string | null;
  image?: string | null;
  width: number;
  /** width / height */
  ratio?: number;
  badge?: "live" | null;
  corner?: string | null;
  /** 0–1: how much has been watched. */
  progress?: number;
  onPress: () => void;
}) {
  const height = Math.round(width / ratio);
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [{ width, opacity: pressed ? 0.7 : 1 }]} accessibilityRole="button" accessibilityLabel={subtitle ? `${title}, ${subtitle}` : title}>
      <View style={[styles.art, { width, height }]}>
        {image ? (
          <Image source={image} style={StyleSheet.absoluteFill} contentFit="cover" transition={150} />
        ) : (
          <View style={[StyleSheet.absoluteFill, styles.placeholder]}>
            <Text style={styles.initial}>{title.trim().charAt(0).toUpperCase()}</Text>
          </View>
        )}
        {badge === "live" && (
          <View style={[styles.badge, { backgroundColor: C.live }]}>
            <Text style={styles.badgeText}>LIVE</Text>
          </View>
        )}
        {corner ? (
          <View style={styles.corner}>
            <Text style={styles.cornerText}>{corner}</Text>
          </View>
        ) : null}
        {progress != null && progress > 0 ? (
          <View style={styles.track}>
            <View style={[styles.fill, { width: `${Math.min(100, progress * 100)}%` }]} />
          </View>
        ) : null}
      </View>
      <Text style={styles.title} numberOfLines={2}>
        {title}
      </Text>
      {subtitle ? (
        <Text style={styles.subtitle} numberOfLines={1}>
          {subtitle}
        </Text>
      ) : null}
    </Pressable>
  );
}

/** Titled horizontal row. Renders nothing when empty. */
export function Rail<T>({
  title,
  data,
  render,
  keyOf,
  action,
}: {
  title: string;
  data: T[];
  render: (item: T) => React.ReactElement;
  keyOf: (item: T) => string;
  action?: { label: string; onPress: () => void };
}) {
  if (!data.length) return null;
  return (
    <View style={styles.rail}>
      <View style={styles.railHead}>
        <Text style={styles.railTitle}>{title}</Text>
        {action ? (
          <Pressable onPress={action.onPress} hitSlop={10}>
            <Text style={styles.railAction}>{action.label}</Text>
          </Pressable>
        ) : null}
      </View>
      <FlatList
        horizontal
        data={data}
        keyExtractor={keyOf}
        renderItem={({ item }) => render(item)}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: PAD, gap: 12 }}
      />
    </View>
  );
}

export function Button({
  label,
  onPress,
  kind = "primary",
  disabled,
  style,
}: {
  label: string;
  onPress: () => void;
  kind?: "primary" | "secondary";
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const primary = kind === "primary";
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      style={({ pressed }) => [
        styles.btn,
        primary ? { backgroundColor: C.accent } : { backgroundColor: C.surface3 },
        { opacity: disabled ? 0.5 : pressed ? 0.8 : 1 },
        style,
      ]}
    >
      <Text style={[styles.btnText, { color: primary ? "#fff" : C.text }]}>{label}</Text>
    </Pressable>
  );
}

export function Loading() {
  return (
    <View style={styles.center}>
      <ActivityIndicator color={C.accent} size="large" />
    </View>
  );
}

export function Message({ title, body, children }: { title: string; body?: string; children?: ReactNode }) {
  return (
    <View style={styles.center}>
      <Text style={styles.msgTitle}>{title}</Text>
      {body ? <Text style={styles.msgBody}>{body}</Text> : null}
      {children}
    </View>
  );
}

export function Kicker({ children, color = C.cyan }: { children: ReactNode; color?: string }) {
  return <Text style={[styles.kicker, { color }]}>{children}</Text>;
}

export function Scrim() {
  return <LinearGradient colors={["transparent", "rgba(11,11,11,0.95)"]} style={StyleSheet.absoluteFill} />;
}

const styles = StyleSheet.create({
  art: { borderRadius: 6, overflow: "hidden", backgroundColor: C.surface2 },
  placeholder: { alignItems: "center", justifyContent: "center", backgroundColor: C.surface3 },
  initial: { color: C.faint, fontSize: 36, fontWeight: "800" },
  badge: { position: "absolute", top: 6, left: 6, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 3 },
  badgeText: { color: "#fff", fontSize: 10, fontWeight: "800", letterSpacing: 1 },
  corner: { position: "absolute", bottom: 6, right: 6, backgroundColor: C.scrim, paddingHorizontal: 5, paddingVertical: 1, borderRadius: 3 },
  cornerText: { color: "#fff", fontSize: 11, fontWeight: "600" },
  track: { position: "absolute", left: 0, right: 0, bottom: 0, height: 3, backgroundColor: "rgba(255,255,255,0.25)" },
  fill: { height: 3, backgroundColor: C.accent },
  title: { color: C.text, fontSize: 13, fontWeight: "600", marginTop: 6 },
  subtitle: { color: C.muted, fontSize: 12, marginTop: 2 },
  rail: { marginTop: 22 },
  railHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", paddingHorizontal: PAD, marginBottom: 10 },
  railTitle: { color: C.text, fontSize: 17, fontWeight: "800" },
  railAction: { color: C.cyan, fontSize: 13, fontWeight: "600" },
  btn: { paddingVertical: 12, paddingHorizontal: 18, borderRadius: 8, alignItems: "center" },
  btnText: { fontSize: 15, fontWeight: "700" },
  center: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: C.bg, padding: 24, gap: 10 },
  msgTitle: { color: C.text, fontSize: 20, fontWeight: "800", textAlign: "center" },
  msgBody: { color: C.muted, fontSize: 15, textAlign: "center" },
  kicker: { fontSize: 12, fontWeight: "800", letterSpacing: 1.5 },
});
