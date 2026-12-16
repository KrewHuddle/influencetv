import { Linking, Platform } from "react-native";

/** Transit TV has its own app; Influence TV sends people to it. */
export const TRANSIT_APP_URL = Platform.select({
  ios: "https://apps.apple.com/app/id6846221358",
  android: "https://play.google.com/store/apps/details?id=com.gettransittv.app",
  default: "https://gettransittv.com",
});

export function openTransitTV(): void {
  void Linking.openURL(TRANSIT_APP_URL).catch(() => undefined);
}
