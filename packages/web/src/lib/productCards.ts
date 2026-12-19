"use client";
import { useEffect, useMemo, useRef } from "react";
import useSWR from "swr";
import { api, swrFetcher } from "@/lib/api";
import { API_URL } from "@/lib/constants";
import { anonId, tvPlatform } from "@/lib/watchBeat";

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

/** The product moments in a video and the one on screen at time `t`. */
export function useVideoMoments(videoId: string | null | undefined, t: number, dismissed?: string | null) {
  const { data } = useSWR<{ cardSeconds: number; moments: Moment[] }>(videoId ? `/api/videos/${videoId}/moments` : null, swrFetcher, {
    shouldRetryOnError: false,
    revalidateOnFocus: false,
  });
  const moments = useMemo(() => data?.moments ?? [], [data]);
  const cardWindow = data?.cardSeconds ?? 20;
  const active = useMemo(() => {
    const m = moments.filter((x) => t >= x.at && t < x.at + cardWindow).sort((a, b) => b.at - a.at)[0];
    return m && momentKey(m) !== dismissed ? m : null;
  }, [moments, t, cardWindow, dismissed]);
  return { moments, active };
}

/** Count a card as seen once while it is up (paid cards are charged per view). */
export function useCardView(card: Moment | null, ctx: { videoId?: string | null; channelId?: string | null; context: "vod" | "linear" }) {
  const seen = useRef<string | null>(null);
  const key = card ? `${momentKey(card)}:${ctx.videoId ?? ctx.channelId}` : null;
  useEffect(() => {
    if (!card || !key || seen.current === key) return;
    seen.current = key;
    void api
      .post("/api/product-cards/view", {
        productId: card.productId,
        promotionId: card.promotionId,
        videoId: ctx.videoId ?? null,
        channelId: ctx.channelId ?? null,
        context: ctx.context,
        platform: tvPlatform(),
        anonId: anonId(),
      })
      .catch(() => undefined);
  }, [card, key, ctx.videoId, ctx.channelId, ctx.context]);
}

export function recordCardClick(card: Moment): void {
  void api.post("/api/product-cards/click", { productId: card.productId, promotionId: card.promotionId }).catch(() => undefined);
}

/** Where an affiliate card's "Buy at …" goes (counted, then on to the retailer). */
export function retailerUrl(card: Moment, src: { videoId?: string | null; channelId?: string | null }): string {
  const q = new URLSearchParams({
    ...(src.videoId ? { v: src.videoId } : {}),
    ...(src.channelId ? { c: src.channelId } : {}),
    src: "card",
  });
  return `${API_URL}/api/shop/products/${card.productId}/out?${q.toString()}`;
}
