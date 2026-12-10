import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { useNavigation } from "@react-navigation/native";
import type { StackNavigationProp } from "@react-navigation/stack";
import type { RootStackParamList } from "../navigation/RootNavigator";
import { Button } from "./Button";
import { COLORS } from "../lib/constants";
import { useAuthStore } from "../store/authStore";
import { TRANSIT_SLUG } from "../lib/types";

export function TopNav() {
  const navigation = useNavigation<StackNavigationProp<RootStackParamList>>();
  const signedIn = useAuthStore((s) => s.user !== null);

  return (
    <View style={styles.bar}>
      <Text style={styles.wordmark}>
        INFLUENCE <Text style={styles.wordmarkAccent}>TV</Text>
      </Text>
      <View style={styles.links}>
        <Button label="Live Guide" onSelect={() => navigation.navigate("LiveTV")} />
        <Button label="On Demand" onSelect={() => navigation.navigate("Browse")} />
        <Button label="Transit TV" onSelect={() => navigation.navigate("Transit", { slug: TRANSIT_SLUG })} />
        <Button label="Search" onSelect={() => navigation.navigate("Search")} />
        <Button
          label={signedIn ? "Account" : "Sign In"}
          onSelect={() => navigation.navigate("Account")}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 20,
  },
  wordmark: { color: COLORS.white, fontSize: 30, fontWeight: "800", letterSpacing: 4 },
  wordmarkAccent: { color: COLORS.accent },
  links: { flexDirection: "row", gap: 12 },
});
