import { ApiError, api } from "./api";
import { watchRewardedAd } from "./ads";

export interface UnlockResult {
  unlocked: true;
  method: "coins" | "ad" | "already";
  coins: number;
}

export const unlockWithCoins = (videoId: string) => api.post<UnlockResult>("/api/transit/me/unlock", { videoId, method: "coins" });

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Watch a rewarded ad, then unlock once Google has told the server it was watched. */
export async function unlockWithAd(userId: string, videoId: string): Promise<UnlockResult> {
  await watchRewardedAd(userId, videoId);
  // Google's confirmation reaches the server a moment after the ad closes.
  for (let i = 0; ; i++) {
    try {
      return await api.post<UnlockResult>("/api/transit/me/unlock", { videoId, method: "ad" });
    } catch (e) {
      if (e instanceof ApiError && e.code === "NO_AD_REWARD" && i < 6) {
        await wait(1500);
        continue;
      }
      throw e;
    }
  }
}
