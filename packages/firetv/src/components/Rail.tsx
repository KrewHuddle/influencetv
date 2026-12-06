import React, { type ReactNode } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { COLORS } from "../lib/constants";

/** Titled horizontal row. Renders nothing when it has no children. */
export function Rail({ title, children }: { title: string; children: ReactNode[] }) {
  if (children.length === 0) return null;
  return (
    <View style={styles.rail}>
      <Text style={styles.title}>{title}</Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.row}
        // Let focused cards scale without being clipped by the row.
        style={styles.scroll}
      >
        {children}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  rail: { marginTop: 28 },
  title: {
    color: COLORS.white,
    fontSize: 20,
    fontWeight: "800",
    letterSpacing: 2,
    marginBottom: 6,
  },
  scroll: { marginHorizontal: -12 },
  row: { gap: 18, paddingVertical: 12, paddingHorizontal: 12 },
});
