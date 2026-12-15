import { Alert, Platform } from "react-native";
import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { api } from "./api";
import { C } from "./theme";

const ASKED = "transit.push.asked";
const ASK_EVERY_MS = 14 * 86400 * 1000;

// "New episode" pushes for the shows on Transit TV. Signed-out viewers get them too.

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

/** Tells the server where to send. Asks first with a short note, then the system prompt. Quietly does nothing when it can't. */
export async function registerPush(): Promise<string | null> {
  if (Platform.OS === "web" || !Device.isDevice) return null;
  try {
    if (Platform.OS === "android") {
      await Notifications.setNotificationChannelAsync("default", {
        name: "New episodes",
        importance: Notifications.AndroidImportance.HIGH,
        lightColor: C.amber,
      });
    }
    const current = await Notifications.getPermissionsAsync();
    let status = current.status;
    if (status !== "granted") {
      if (!current.canAskAgain) return null;
      // "Not now" is respected for two weeks.
      const asked = Number((await SecureStore.getItemAsync(ASKED)) ?? 0);
      if (Date.now() - asked < ASK_EVERY_MS) return null;
      await SecureStore.setItemAsync(ASKED, String(Date.now()));
      const yes = await new Promise<boolean>((resolve) =>
        Alert.alert(
          "Never miss a new episode",
          "Get a heads-up when the shows you watch drop new episodes.",
          [
            { text: "Not now", style: "cancel", onPress: () => resolve(false) },
            { text: "Turn on", onPress: () => resolve(true) },
          ],
          { cancelable: true, onDismiss: () => resolve(false) }
        )
      );
      if (!yes) return null;
      status = (await Notifications.requestPermissionsAsync()).status;
    }
    if (status !== "granted") return null;

    const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    if (!projectId) return null;
    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
    await api.post("/api/push/tokens", {
      token,
      platform: Platform.OS === "ios" ? "ios" : "android",
      notifyLive: false,
      notifyEpisodes: true,
    });
    return token;
  } catch {
    return null;
  }
}
