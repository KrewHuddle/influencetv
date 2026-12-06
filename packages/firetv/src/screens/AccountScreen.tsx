import React from "react";
import { StyleSheet, Text, View } from "react-native";
import type { StackScreenProps } from "@react-navigation/stack";
import type { RootStackParamList } from "../navigation/RootNavigator";
import { Button } from "../components/Button";
import { COLORS } from "../lib/constants";
import { useAuthStore } from "../store/authStore";

type Props = StackScreenProps<RootStackParamList, "Account">;

const PLAN_LABEL: Record<string, string> = { free: "Free", premium: "Premium", ultra: "Ultra" };

export function AccountScreen({ navigation }: Props) {
  const user = useAuthStore((s) => s.user);
  const signOut = useAuthStore((s) => s.signOut);

  if (!user) {
    return (
      <View style={styles.container}>
        <Text style={styles.name}>You\u2019re watching as a guest</Text>
        <Text style={styles.meta}>Sign in to unlock the channels and videos on your plan.</Text>
        <View style={styles.actions}>
          <Button
            primary
            hasTVPreferredFocus
            label="Sign In"
            onSelect={() => navigation.navigate("CodeLogin")}
          />
          <Button label="Go Back" onSelect={() => navigation.goBack()} />
        </View>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <Text style={styles.name}>{user.displayName ?? "Viewer"}</Text>
      <Text style={styles.meta}>{user.email}</Text>
      <Text style={styles.plan}>Plan: {PLAN_LABEL[user.plan] ?? user.plan}</Text>
      <View style={styles.actions}>
        <Button hasTVPreferredFocus label="Go Back" onSelect={() => navigation.goBack()} />
        <Button label="Sign Out" onSelect={() => void signOut()} />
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
    gap: 12,
  },
  name: { color: COLORS.white, fontSize: 40, fontWeight: "800" },
  meta: { color: COLORS.textSecondary, fontSize: 22 },
  plan: { color: COLORS.textMuted, fontSize: 20 },
  actions: { flexDirection: "row", gap: 16, marginTop: 28 },
});
