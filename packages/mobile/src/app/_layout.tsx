import React, { useEffect } from "react";
import { Platform } from "react-native";
import { Stack, router } from "expo-router";
import { StatusBar } from "expo-status-bar";
import * as Notifications from "expo-notifications";
import { registerPush } from "@/lib/push";
import { C } from "@/lib/theme";
import { useAuth } from "@/store/auth";

export default function RootLayout() {
  const hydrate = useAuth((s) => s.hydrate);

  useEffect(() => {
    void hydrate();
    // Ask for notifications a moment after launch, not over the splash screen.
    const t = setTimeout(() => void registerPush(), 4000);
    return () => clearTimeout(t);
  }, [hydrate]);

  // A tapped notification opens the channel or show it is about.
  useEffect(() => {
    if (Platform.OS === "web") return;
    const open = (data: unknown) => {
      const path = (data as { path?: unknown } | undefined)?.path;
      if (typeof path === "string" && path.startsWith("/")) router.push(path as never);
    };
    const last = Notifications.getLastNotificationResponse();
    if (last) open(last.notification.request.content.data);
    const sub = Notifications.addNotificationResponseReceivedListener((r) => open(r.notification.request.content.data));
    return () => sub.remove();
  }, []);

  return (
    <>
      <StatusBar style="light" />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: C.bg },
          headerTintColor: C.text,
          headerTitleStyle: { fontWeight: "700" },
          headerBackButtonDisplayMode: "minimal",
          contentStyle: { backgroundColor: C.bg },
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="live/[slug]" options={{ title: "" }} />
        <Stack.Screen name="watch/[id]" options={{ title: "" }} />
        <Stack.Screen name="show/[slug]" options={{ title: "" }} />
        <Stack.Screen name="events/[slug]" options={{ title: "" }} />
        <Stack.Screen name="channel/[slug]" options={{ title: "" }} />
      </Stack>
    </>
  );
}
