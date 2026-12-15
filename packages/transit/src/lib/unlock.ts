import { ApiError, api } from "./api";
import { watchRewardedAd } from "./ads";

export interface UnlockResult {
  unlocked: true;
  method: "coins" | "ad" | "already";
  coins: number;
}

export const unlockWithCoins = (videoId: string) => api.post<UnlockResult>("/api/transit/me/unlock", { videoId, method: "coins" });

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface AdReward {
  given: number;
  coins: number;
}

/** Watch a rewarded ad for coins. Resolves once Google has told the server it was watched. */
export async function earnCoinsWithAd(userId: string): Promise<AdReward> {
  await watchRewardedAd(userId, "coins");
  for (let i = 0; ; i++) {
    try {
      return await api.post<AdReward>("/api/transit/me/ad-reward");
    } catch (e) {
      if (e instanceof ApiError && e.code === "NO_AD_REWARD" && i < 8) {
        await wait(1500);
        continue;
      }
      throw e;
    }
  }
}
