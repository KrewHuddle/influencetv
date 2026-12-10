import React from "react";
import type { ColorValue } from "react-native";
import { Tabs } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import { C } from "@/lib/theme";

type Icon = React.ComponentProps<typeof Ionicons>["name"];
const icon = (name: Icon) =>
  function TabIcon({ color, size }: { color: ColorValue; size: number }) {
    return <Ionicons name={name} color={color as string} size={size} />;
  };

export default function TabLayout() {
  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: C.bg },
        headerTintColor: C.text,
        headerTitleStyle: { fontWeight: "800" },
        tabBarStyle: { backgroundColor: C.bg, borderTopColor: C.surface3 },
        tabBarActiveTintColor: C.accent,
        tabBarInactiveTintColor: C.faint,
        sceneStyle: { backgroundColor: C.bg },
      }}
    >
      <Tabs.Screen name="index" options={{ title: "Home", headerShown: false, tabBarIcon: icon("home") }} />
      <Tabs.Screen name="live" options={{ title: "Live", tabBarIcon: icon("radio") }} />
      <Tabs.Screen name="transit" options={{ title: "Transit", headerShown: false, tabBarIcon: icon("flash") }} />
      <Tabs.Screen name="search" options={{ title: "Search", tabBarIcon: icon("search") }} />
      <Tabs.Screen name="account" options={{ title: "Account", tabBarIcon: icon("person-circle") }} />
    </Tabs>
  );
}
