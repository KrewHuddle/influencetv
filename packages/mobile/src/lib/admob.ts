import { Platform } from "react-native";

/**
 * Google AdMob is the backup when we have no ad of our own to show. It is
 * off until real ad unit IDs are set at build time:
 *   EXPO_PUBLIC_ADMOB_INTERSTITIAL_IOS / EXPO_PUBLIC_ADMOB_INTERSTITIAL_ANDROID
 * (and the AdMob app IDs in app.json). In development, Google's test ads run.
 * Ads are non-personalized, so no tracking prompt is needed.
 */
type Mod = typeof import("react-native-google-mobile-ads");
let mod: Mod | null = null;
let started: Promise<void> | null = null;

function load(): Mod | null {
  if (mod) return mod;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    mod = require("react-native-google-mobile-ads") as Mod;
  } catch {
    mod = null; // an older build without the native module
  }
  return mod;
}

function unitId(): string | null {
  const m = load();
  if (!m) return null;
  const real = Platform.OS === "ios" ? process.env.EXPO_PUBLIC_ADMOB_INTERSTITIAL_IOS : process.env.EXPO_PUBLIC_ADMOB_INTERSTITIAL_ANDROID;
  if (real) return real;
  return __DEV__ ? m.TestIds.INTERSTITIAL : null;
}

export const admobEnabled = (): boolean => unitId() !== null;

/**
 * Show one AdMob full-screen ad, then resolve. Resolves right away when AdMob
 * is off, has nothing to show, or takes longer than `waitMs` to load, so the
 * viewer is never stuck waiting on an ad.
 */
export async function showAdmobInterstitial(waitMs = 4000): Promise<void> {
  const m = load();
  const id = unitId();
  if (!m || !id) return;
  try {
    started ??= m.default().initialize().then(() => undefined);
    await started;
  } catch {
    return;
  }
  const ad = m.InterstitialAd.createForAdRequest(id, { requestNonPersonalizedAdsOnly: true });
  await new Promise<void>((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      unsubs.forEach((u) => u());
      resolve();
    };
    const timer = setTimeout(finish, waitMs);
    const unsubs = [
      ad.addAdEventListener(m.AdEventType.LOADED, () => {
        clearTimeout(timer);
        ad.show().catch(finish);
      }),
      ad.addAdEventListener(m.AdEventType.CLOSED, finish),
      ad.addAdEventListener(m.AdEventType.ERROR, () => {
        clearTimeout(timer);
        finish();
      }),
    ];
    ad.load();
  });
}
