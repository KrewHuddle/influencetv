import { useEffect, useMemo, useRef, useState } from "react";
import { Platform } from "react-native";
import { api } from "./api";
import { API_URL, SITE_URL } from "./config";
import { anonId } from "./watchBeat";

/** A product card over a show: set by hand or placed automatically (maybe paid). */
export interface Moment {
  at: number;
  productId: string;
  title: string;
  thumbnailUrl: string | null;
  priceCents: number;
  compareAtCents: number | null;
  kind: "sold" | "affiliate";
  retailer: string | null;
  sponsored: boolean;
  promotionId: string | null;
  source: "manual" | "auto";
}

export const momentKey = (m: Moment) => `${m.productId}@${m.at}`;

/** The moments in a video, and the one up at `t` seconds. */
export function useVideoMoments(videoId: string | null | undefined, t: number, dismissed?: string | null) {
  const [data, setData] = useState<{ cardSeconds: number; moments: Moment[] } | null>(null);
  useEffect(() => {
    if (!videoId) return;
    let off = false;
    api
      .get<{ cardSeconds: number; moments: Moment[] }>(`/api/videos/${videoId}/moments`)
      .then((d) => !off && setData(d))
      .catch(() => undefined);
    return () => {
      off = true;
    };
  }, [videoId]);
  const moments = useMemo(() => data?.moments ?? [], [data]);
  const span = data?.cardSeconds ?? 20;
  const active = useMemo(() => {
    const m = moments.filter((x) => t >= x.at && t < x.at + span).sort((a, b) => b.at - a.at)[0];
    return m && momentKey(m) !== dismissed ? m : null;
  }, [moments, t, span, dismissed]);
  return { moments, active };
}

/** Count a card once while it is up (paid cards are charged per view). */
export function useCardView(card: Moment | null, ctx: { videoId?: string | null; channelId?: string | null; context: "vod" | "linear" }) {
  const seen = useRef<string | null>(null);
  const key = card ? `${momentKey(card)}:${ctx.videoId ?? ctx.channelId}` : null;
  useEffect(() => {
    if (!card || !key || seen.current === key) return;
    seen.current = key;
    void anonId().then((id) =>
      api
        .post("/api/product-cards/view", {
          productId: card.productId,
          promotionId: card.promotionId,
          videoId: ctx.videoId ?? null,
          channelId: ctx.channelId ?? null,
          context: ctx.context,
          platform: Platform.OS,
          anonId: id,
        })
        .catch(() => undefined)
    );
  }, [card, key, ctx.videoId, ctx.channelId, ctx.context]);
}

export function recordCardClick(card: Moment): void {
  void api.post("/api/product-cards/click", { productId: card.productId, promotionId: card.promotionId }).catch(() => undefined);
}

/** Where tapping the card goes: the retailer (via our counted link) or the product page. */
export function cardUrl(card: Moment, src: { videoId?: string | null; channelId?: string | null }): string {
  const q = [src.videoId ? `v=${src.videoId}` : "", src.channelId ? `c=${src.channelId}` : "", "src=app"].filter(Boolean).join("&");
  return card.kind === "affiliate"
    ? `${API_URL}/api/shop/products/${card.productId}/out?${q}`
    : `${SITE_URL}/shop/product/${card.productId}?${q}`;
}
