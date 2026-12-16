import { api } from "./api";
import { API_URL } from "./config";

/** One of our own ads (sold through Influence TV), ready to play. */
export interface HouseAd {
  creativeVideoId: string;
  hlsUrl: string;
  durationSeconds: number;
  advertiserName?: string | null;
  beaconUrl: string | null;
}

/**
 * Our own pre-roll for a video, if one is booked. Premium viewers get none
 * (the API decides from the sign-in). `count=play` means the ad is only
 * counted when it actually starts (see fireBeacon).
 */
export async function fetchPreroll(videoId: string): Promise<HouseAd | null> {
  try {
    const r = await api.get<{ preroll: HouseAd | null }>(`/api/ads/vod?videoId=${encodeURIComponent(videoId)}&count=play`);
    return r.preroll?.hlsUrl ? r.preroll : null;
  } catch {
    return null;
  }
}

/** Tell the network the ad started (pays the channel its share). */
export function fireBeacon(url: string | null): void {
  if (!url) return;
  void fetch(url.startsWith("http") ? url : `${API_URL}${url}`, { method: "GET", credentials: "omit" }).catch(() => undefined);
}
