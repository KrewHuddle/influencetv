// Rewarded ads run in the phone apps only.
export const adsAvailable = () => false;
export class AdNotWatched extends Error {}
export async function watchRewardedAd(_userId: string, _customData: string): Promise<void> {
  throw new Error("Ad unlocks are in the Transit TV app.");
}
