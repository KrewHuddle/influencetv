import React, { useCallback, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { useFocusEffect } from "@react-navigation/native";
import type { StackScreenProps } from "@react-navigation/stack";
import { format } from "date-fns";
import type { RootStackParamList } from "../navigation/RootNavigator";
import { FocusableCard } from "../components/FocusableCard";
import { api } from "../lib/api";
import { COLORS, SAFE } from "../lib/constants";
import type { GuideChannel, GuideItem } from "../lib/types";

type Props = StackScreenProps<RootStackParamList, "LiveTV">;

const slot = (item: GuideItem) =>
  `${format(new Date(item.start_time), "h:mm a")} \u2013 ${format(new Date(item.end_time), "h:mm a")}`;

export function LiveTVScreen({ navigation }: Props) {
  const [channels, setChannels] = useState<GuideChannel[] | null>(null);

  useFocusEffect(
    useCallback(() => {
      api
        .get<{ channels: GuideChannel[] }>("/api/channels/guide")
        .then((d) => setChannels(d.channels ?? []))
        .catch(() => setChannels((prev) => prev ?? []));
    }, [])
  );

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.title}>Live Guide</Text>
      {(channels ?? []).map((ch, i) => {
        const now = Date.now();
        const items = ch.items ?? [];
        const current = items.find(
          (it) => new Date(it.start_time).getTime() <= now && new Date(it.end_time).getTime() > now
        );
        const next = items.find((it) => new Date(it.start_time).getTime() > now);
        // On air = something is scheduled right now (status alone can be stale).
        const onAir = Boolean(current);
        return (
          <FocusableCard
            key={ch.id}
            hasTVPreferredFocus={i === 0}
            focusScale={1.02}
            accessibilityLabel={`Channel ${ch.number ?? ""} ${ch.name}`}
            onSelect={() => navigation.navigate("ChannelPlayer", { channelId: ch.id, slug: ch.slug })}
            style={styles.row}
          >
            <Text style={styles.number}>{ch.number ?? ""}</Text>
            <View style={styles.channel}>
              <Text style={styles.channelName} numberOfLines={1}>
                {ch.name}
              </Text>
              <Text style={[styles.state, onAir && styles.stateLive]}>
                {onAir ? "ON AIR" : "OFF AIR"}
              </Text>
            </View>
            <View style={styles.programme}>
              <Text style={styles.now} numberOfLines={1}>
                {current?.title ?? "No programme scheduled"}
              </Text>
              {current ? <Text style={styles.meta}>{slot(current)}</Text> : null}
            </View>
            <View style={styles.programme}>
              {next ? (
                <>
                  <Text style={styles.next} numberOfLines={1}>
                    Next: {next.title}
                  </Text>
                  <Text style={styles.meta}>{slot(next)}</Text>
                </>
              ) : null}
            </View>
          </FocusableCard>
        );
      })}
      {channels === null && <Text style={styles.empty}>Loading\u2026</Text>}
      {channels?.length === 0 && <Text style={styles.empty}>No channels yet.</Text>}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.black },
  content: { paddingHorizontal: SAFE.x, paddingVertical: SAFE.y, gap: 12 },
  title: { color: COLORS.white, fontSize: 40, fontWeight: "800", marginBottom: 12 },
  row: { paddingVertical: 18, paddingHorizontal: 24, flexDirection: "row", alignItems: "center", gap: 24 },
  number: { color: COLORS.textMuted, fontSize: 30, fontWeight: "800", width: 48 },
  channel: { width: 280 },
  channelName: { color: COLORS.white, fontSize: 26, fontWeight: "700" },
  state: { color: COLORS.textMuted, fontSize: 14, fontWeight: "800", letterSpacing: 1, marginTop: 2 },
  stateLive: { color: COLORS.live },
  programme: { flex: 1 },
  now: { color: COLORS.white, fontSize: 22, fontWeight: "600" },
  next: { color: COLORS.textSecondary, fontSize: 20 },
  meta: { color: COLORS.textMuted, fontSize: 16, marginTop: 2 },
  empty: { color: COLORS.textMuted, fontSize: 22 },
});
