import { Platform } from "react-native";
import mobileAds, { AdEventType, RewardedAd, RewardedAdEventType, TestIds } from "react-native-google-mobile-ads";
import { requestTrackingPermissionsAsync } from "expo-tracking-transparency";
import { ADMOB_REWARDED } from "./config";

// A rewarded ad unlocks one episode. Google tells our server the ad was
// watched (server-side verification, with the viewer and episode attached),
// and only then does the unlock go through.

const unitId = (Platform.OS === "ios" ? ADMOB_REWARDED.ios : ADMOB_REWARDED.android) || TestIds.REWARDED;
let started: Promise<unknown> | null = null;

function start() {
  started ??= (async () => {
    if (Platform.OS === "ios") await requestTrackingPermissionsAsync().catch(() => undefined);
    await mobileAds().initialize();
  })();
  return started;
}

export const adsAvailable = () => true;

export class AdNotWatched extends Error {}

/** Show a rewarded ad. Resolves once the viewer earned the reward and closed it. */
export async function watchRewardedAd(userId: string, videoId: string): Promise<void> {
  await start();
  const ad = RewardedAd.createForAdRequest(unitId, {
    serverSideVerificationOptions: { userId, customData: videoId },
  });
  await new Promise<void>((resolve, reject) => {
    let earned = false;
    const subs = [
      ad.addAdEventListener(RewardedAdEventType.LOADED, () => void ad.show().catch(reject)),
      ad.addAdEventListener(RewardedAdEventType.EARNED_REWARD, () => {
        earned = true;
      }),
      ad.addAdEventListener(AdEventType.CLOSED, () => {
        subs.forEach((u) => u());
        if (earned) resolve();
        else reject(new AdNotWatched("Watch the whole ad to unlock the episode."));
      }),
      ad.addAdEventListener(AdEventType.ERROR, (e) => {
        subs.forEach((u) => u());
        reject(new Error(e?.message || "No ad is available right now. Try again in a minute."));
      }),
    ];
    ad.load();
  });
}
