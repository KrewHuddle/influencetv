import React from "react";
import { NavigationContainer } from "@react-navigation/native";
import { createStackNavigator } from "@react-navigation/stack";
import { useAuthStore } from "../store/authStore";
import { COLORS } from "../lib/constants";
import { SplashScreen } from "../screens/SplashScreen";
import { CodeLoginScreen } from "../screens/CodeLoginScreen";
import { HomeScreen } from "../screens/HomeScreen";
import { LiveTVScreen } from "../screens/LiveTVScreen";
import { ChannelPlayerScreen } from "../screens/ChannelPlayerScreen";
import { VODPlayerScreen } from "../screens/VODPlayerScreen";
import { BrowseScreen } from "../screens/BrowseScreen";
import { AccountScreen } from "../screens/AccountScreen";
import { ShowScreen } from "../screens/ShowScreen";
import { TransitScreen } from "../screens/TransitScreen";
import { SearchScreen } from "../screens/SearchScreen";

export type RootStackParamList = {
  Splash: undefined;
  CodeLogin: undefined;
  Home: undefined;
  LiveTV: undefined;
  ChannelPlayer: { channelId: string; slug: string };
  /** `queue`: what plays next, in order (the rest of a season). */
  VODPlayer: { videoId: string; queue?: string[] };
  Show: { slug: string };
  /** `startId`: the video to start on. */
  Transit: { slug: string; startId?: string };
  /** `channel`: open on that channel's videos. */
  Browse: { channel?: string } | undefined;
  Search: undefined;
  Account: undefined;
};

const Stack = createStackNavigator<RootStackParamList>();

// Watching never requires an account — channels, the guide and the catalogue
// are public API. Signing in (Account → code on your phone) only unlocks
// Premium content, so it is a screen in the stack rather than a gate.
export function RootNavigator() {
  const hydrated = useAuthStore((s) => s.hydrated);

  return (
    <NavigationContainer>
      <Stack.Navigator
        screenOptions={{
          headerShown: false,
          animationEnabled: false, // stack transitions stutter on Fire TV sticks
          cardStyle: { backgroundColor: COLORS.black },
        }}
      >
        {!hydrated ? (
          <Stack.Screen name="Splash" component={SplashScreen} />
        ) : (
          <>
            <Stack.Screen name="Home" component={HomeScreen} />
            <Stack.Screen name="LiveTV" component={LiveTVScreen} />
            <Stack.Screen name="ChannelPlayer" component={ChannelPlayerScreen} />
            <Stack.Screen name="VODPlayer" component={VODPlayerScreen} />
            <Stack.Screen name="Browse" component={BrowseScreen} />
            <Stack.Screen name="Show" component={ShowScreen} />
            <Stack.Screen name="Transit" component={TransitScreen} />
            <Stack.Screen name="Search" component={SearchScreen} />
            <Stack.Screen name="Account" component={AccountScreen} />
            <Stack.Screen name="CodeLogin" component={CodeLoginScreen} />
          </>
        )}
      </Stack.Navigator>
    </NavigationContainer>
  );
}
