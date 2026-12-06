import React from "react";
import { StyleSheet, Text } from "react-native";
import { FocusableCard } from "./FocusableCard";
import { COLORS } from "../lib/constants";

interface Props {
  label: string;
  onSelect: () => void;
  hasTVPreferredFocus?: boolean;
  /** Filled lemon when focused; `primary` is also lemon-outlined at rest. */
  primary?: boolean;
}

export function Button({ label, onSelect, hasTVPreferredFocus, primary }: Props) {
  return (
    <FocusableCard
      onSelect={onSelect}
      hasTVPreferredFocus={hasTVPreferredFocus}
      accessibilityLabel={label}
      style={styles.base}
    >
      {(focused) => (
        <Text
          style={[
            styles.label,
            primary && styles.primaryLabel,
            focused && styles.focusedLabel,
          ]}
        >
          {label}
        </Text>
      )}
    </FocusableCard>
  );
}

const styles = StyleSheet.create({
  base: { backgroundColor: COLORS.surface2 },
  label: {
    color: COLORS.white,
    fontSize: 22,
    fontWeight: "700",
    paddingVertical: 12,
    paddingHorizontal: 28,
  },
  primaryLabel: { color: COLORS.accent },
  focusedLabel: { backgroundColor: COLORS.accent, color: COLORS.onAccent },
});
