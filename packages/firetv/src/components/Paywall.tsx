import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { useNavigation } from "@react-navigation/native";
import type { StackNavigationProp } from "@react-navigation/stack";
import type { RootStackParamList } from "../navigation/RootNavigator";
import { Button } from "./Button";
import { COLORS } from "../lib/constants";
import { useAuthStore } from "../store/authStore";

/** Shown instead of the player when content needs a Premium account. */
export function Paywall({ what }: { what: "channel" | "video" }) {
  const navigation = useNavigation<StackNavigationProp<RootStackParamList>>();
  const signedIn = useAuthStore((s) => s.user !== null);

  return (
    <View style={styles.container}>
      <Text style={styles.badge}>PREMIUM</Text>
      <Text style={styles.title}>This {what} is for Premium members</Text>
      <Text style={styles.body}>
        {signedIn
          ? "Your account doesn\u2019t include Premium yet."
          : "Sign in with a Premium account to watch."}
      </Text>
      <View style={styles.actions}>
        {!signedIn && (
          <Button
            primary
            hasTVPreferredFocus
            label="Sign In"
            onSelect={() => navigation.navigate("CodeLogin")}
          />
        )}
        <Button hasTVPreferredFocus={signedIn} label="Go Back" onSelect={() => navigation.goBack()} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.black,
    gap: 14,
  },
  badge: { color: COLORS.gold, fontSize: 18, fontWeight: "800", letterSpacing: 3 },
  title: { color: COLORS.white, fontSize: 40, fontWeight: "800" },
  body: { color: COLORS.textSecondary, fontSize: 24 },
  actions: { flexDirection: "row", gap: 16, marginTop: 24 },
});
