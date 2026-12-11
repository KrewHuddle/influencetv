import Constants from "expo-constants";

// Transit TV runs on the Influence TV back end: same API, same accounts.
// EXPO_PUBLIC_API_URL points a development build at another server.
export const API_URL = process.env.EXPO_PUBLIC_API_URL || "https://app.influencetvnetwork.com";
export const SITE_URL = "https://gettransittv.com";
export const INFLUENCE_SITE_URL = "https://influencetvnetwork.com";

const extra = (Constants.expoConfig?.extra ?? {}) as Record<string, string | undefined>;

/** RevenueCat public SDK keys (App Store / Google Play). Empty = purchases off. */
export const REVENUECAT_KEYS = { ios: extra.revenueCatAppleKey ?? "", android: extra.revenueCatGoogleKey ?? "" };
/** AdMob rewarded ad unit ids. Empty = Google's test ads (development only). */
export const ADMOB_REWARDED = { ios: extra.admobRewardedIos ?? "", android: extra.admobRewardedAndroid ?? "" };
