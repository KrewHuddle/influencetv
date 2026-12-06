import React, { useRef, useState, type ReactNode } from "react";
import { Animated, Pressable, StyleSheet, type StyleProp, type ViewStyle } from "react-native";
import { COLORS } from "../lib/constants";

interface Props {
  onSelect?: () => void;
  onFocus?: () => void;
  onBlur?: () => void;
  hasTVPreferredFocus?: boolean;
  accessibilityLabel?: string;
  /** Scale applied while focused. Large tiles want less than small buttons. */
  focusScale?: number;
  style?: StyleProp<ViewStyle>;
  children: ReactNode | ((focused: boolean) => ReactNode);
}

/** Base focusable element for D-pad navigation. Scales + rings on focus. */
export function FocusableCard({
  onSelect,
  onFocus,
  onBlur,
  hasTVPreferredFocus,
  accessibilityLabel,
  focusScale = 1.05,
  style,
  children,
}: Props) {
  const scale = useRef(new Animated.Value(1)).current;
  const [focused, setFocused] = useState(false);

  const animate = (to: number) =>
    Animated.timing(scale, {
      toValue: to,
      duration: 120,
      useNativeDriver: true,
    }).start();

  return (
    <Pressable
      onPress={onSelect}
      hasTVPreferredFocus={hasTVPreferredFocus}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onFocus={() => {
        setFocused(true);
        animate(focusScale);
        onFocus?.();
      }}
      onBlur={() => {
        setFocused(false);
        animate(1);
        onBlur?.();
      }}
    >
      <Animated.View
        style={[styles.card, focused && styles.focused, { transform: [{ scale }] }, style]}
      >
        {typeof children === "function" ? children(focused) : children}
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 4,
    borderWidth: 3,
    borderColor: "transparent",
    backgroundColor: COLORS.surface1,
    overflow: "hidden",
  },
  focused: { borderColor: COLORS.focus },
});
