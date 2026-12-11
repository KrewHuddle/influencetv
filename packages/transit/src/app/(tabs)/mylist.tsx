import React from "react";
import { Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Poster, text } from "@/components/ui";
import { C, F, PAD } from "@/lib/theme";
import { continueWatching, useMyList, useProgress } from "@/store/progress";

/** My List (saved shows) and History (where you left off), kept on this phone. */
export default function MyList() {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const saved = useMyList((s) => s.shows);
  const toggle = useMyList((s) => s.toggle);
  const progress = useProgress((s) => s.shows);
  const forget = useProgress((s) => s.forget);
  const history = continueWatching(progress);
  const cols = 3;
  const w = Math.floor((width - PAD * 2 - 12 * (cols - 1)) / cols);

  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ padding: PAD, paddingTop: insets.top + 8, paddingBottom: 40 }}>
      <Text style={text.title}>My List</Text>
      {saved.length ? (
        <View style={styles.grid}>
          {saved.map((s) => (
            <View key={s.slug}>
              <Poster width={w} title={s.title} image={s.image} onPress={() => router.push({ pathname: "/show/[slug]", params: { slug: s.slug } })} />
              <Pressable onPress={() => toggle(s)} hitSlop={6}>
                <Text style={styles.remove}>Remove</Text>
              </Pressable>
            </View>
          ))}
        </View>
      ) : (
        <Text style={[text.muted, { marginTop: 8 }]}>Tap “My List” on any show to save it here.</Text>
      )}

      <Text style={[text.title, { marginTop: 32 }]}>History</Text>
      {history.length ? (
        <View style={styles.grid}>
          {history.map((h) => (
            <View key={h.showSlug}>
              <Poster
                width={w}
                title={h.showTitle}
                image={h.image}
                subtitle={`Episode ${h.episodeIndex} of ${h.episodeCount}`}
                progress={h.episodeCount ? h.episodeIndex / h.episodeCount : undefined}
                onPress={() => router.push({ pathname: "/play/[id]", params: { id: h.episodeId } })}
              />
              <Pressable onPress={() => forget(h.showSlug)} hitSlop={6}>
                <Text style={styles.remove}>Remove</Text>
              </Pressable>
            </View>
          ))}
        </View>
      ) : (
        <Text style={[text.muted, { marginTop: 8 }]}>Shows you watch will show up here.</Text>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 12, marginTop: 14 },
  remove: { fontFamily: F.medium, fontSize: 12, color: C.muted, marginTop: 4 },
});
