import React, { useEffect } from "react";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import * as SplashScreen from "expo-splash-screen";
import { useFonts } from "expo-font";
import { Sora_700Bold, Sora_800ExtraBold } from "@expo-google-fonts/sora";
import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold } from "@expo-google-fonts/inter";
import { setPurchaseUser } from "@/lib/purchases";
import { C, F } from "@/lib/theme";
import { useAuth } from "@/store/auth";
import { useWallet } from "@/store/wallet";

void SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const [fontsLoaded] = useFonts({ Sora_700Bold, Sora_800ExtraBold, Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold });
  const hydrate = useAuth((s) => s.hydrate);
  const hydrated = useAuth((s) => s.hydrated);
  const userId = useAuth((s) => s.user?.id ?? null);

  useEffect(() => {
    void hydrate();
    void useWallet.getState().loadConfig();
  }, [hydrate]);

  // Signed in or out: purchases follow the account, the wallet reloads.
  useEffect(() => {
    if (!hydrated) return;
    void setPurchaseUser(userId).catch(() => undefined);
    void useWallet.getState().refresh();
  }, [hydrated, userId]);

  useEffect(() => {
    if (fontsLoaded && hydrated) void SplashScreen.hideAsync();
  }, [fontsLoaded, hydrated]);

  if (!fontsLoaded || !hydrated) return null;

  return (
    <>
      <StatusBar style="light" />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: C.bg },
          headerTintColor: C.ink,
          headerTitleStyle: { fontFamily: F.title },
          headerBackButtonDisplayMode: "minimal",
          contentStyle: { backgroundColor: C.bg },
          headerShadowVisible: false,
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="show/[slug]" options={{ title: "" , headerTransparent: true }} />
        <Stack.Screen name="play/[id]" options={{ headerShown: false, animation: "fade" }} />
        <Stack.Screen name="category/[id]" options={{ title: "" }} />
        <Stack.Screen name="wallet" options={{ title: "Coins & Pass", presentation: "modal" }} />
      </Stack>
    </>
  );
}
