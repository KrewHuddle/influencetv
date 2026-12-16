/**
 * Which video or channel sent a shopper to a product (from the TV QR code or a
 * "shop this video" link), kept for a day so checkout can credit the creator.
 */
const KEY = "itv.haggle.source";
const DAY = 24 * 60 * 60 * 1000;
const UUID = /^[0-9a-f-]{36}$/i;

export interface HaggleSource {
  videoId?: string;
  channelId?: string;
}

export function rememberSourceFromUrl(): HaggleSource {
  if (typeof window === "undefined") return {};
  const q = new URLSearchParams(window.location.search);
  const v = q.get("v");
  const c = q.get("c");
  const src: HaggleSource = {
    ...(v && UUID.test(v) ? { videoId: v } : {}),
    ...(c && UUID.test(c) ? { channelId: c } : {}),
  };
  if (src.videoId || src.channelId) {
    try {
      window.localStorage.setItem(KEY, JSON.stringify({ ...src, at: Date.now() }));
    } catch {
      /* storage off: no credit, checkout still works */
    }
  }
  return src;
}

export function readSource(): HaggleSource {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return {};
    const s = JSON.parse(raw) as HaggleSource & { at?: number };
    if (!s.at || Date.now() - s.at > DAY) return {};
    return {
      ...(s.videoId && UUID.test(s.videoId) ? { videoId: s.videoId } : {}),
      ...(s.channelId && UUID.test(s.channelId) ? { channelId: s.channelId } : {}),
    };
  } catch {
    return {};
  }
}

export function clearSource(): void {
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}
