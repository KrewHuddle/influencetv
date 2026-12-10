import { Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { api } from "./api";
import { C } from "./theme";

// "X is live" and "New episode" pushes. Signed-out viewers get them too.

const PREFS = "itv.push.prefs";

export interface PushPrefs {
  live: boolean;
  episodes: boolean;
}

if (Platform.OS !== "web") {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldPlaySound: true,
      shouldSetBadge: false,
      shouldShowBanner: true,
      shouldShowList: true,
    }),
  });
}

export async function loadPushPrefs(): Promise<PushPrefs> {
  try {
    const raw = await AsyncStorage.getItem(PREFS);
    if (raw) return JSON.parse(raw) as PushPrefs;
  } catch {
    /* defaults */
  }
  return { live: true, episodes: true };
}

/** Asks permission (once), then tells the server where to send. Quietly does nothing when it can't. */
export async function registerPush(prefs?: PushPrefs): Promise<string | null> {
  if (Platform.OS === "web" || !Device.isDevice) return null;
  try {
    if (Platform.OS === "android") {
      await Notifications.setNotificationChannelAsync("default", {
        name: "Influence TV",
        importance: Notifications.AndroidImportance.HIGH,
        lightColor: C.accent,
      });
    }
    let { status } = await Notifications.getPermissionsAsync();
    if (status !== "granted") status = (await Notifications.requestPermissionsAsync()).status;
    if (status !== "granted") return null;

    // Set by `eas init` (app.json → extra.eas.projectId).
    const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    if (!projectId) return null;
    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
    const p = prefs ?? (await loadPushPrefs());
    if (prefs) await AsyncStorage.setItem(PREFS, JSON.stringify(prefs));
    await api.post("/api/push/tokens", {
      token,
      platform: Platform.OS === "ios" ? "ios" : "android",
      notifyLive: p.live,
      notifyEpisodes: p.episodes,
    });
    return token;
  } catch {
    return null;
  }
}
