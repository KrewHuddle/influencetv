"use client";
import { useState } from "react";
import useSWR from "swr";
import { swrFetcher } from "@/lib/api";
import { MomentCard } from "@/components/shop/MomentCard";
import { momentKey, useCardView, type Moment } from "@/lib/productCards";

/**
 * On a live channel: the product card up at this moment of what's airing
 * (set by hand or placed automatically). Stays out of the way of a live
 * host's pinned product or auction, which have their own cards.
 */
export function LiveMomentCard({ channelId }: { channelId: string }) {
  const { data } = useSWR<{ videoId: string | null; card: Moment | null; pinned?: unknown; auction?: unknown; flash?: unknown }>(
    `/api/channels/${channelId}/now-shopping`,
    swrFetcher,
    { refreshInterval: 10_000, shouldRetryOnError: false }
  );
  const [dismissed, setDismissed] = useState<string | null>(null);
  const card = data?.card && !data.pinned && !data.auction && !data.flash && momentKey(data.card) !== dismissed ? data.card : null;
  useCardView(card, { videoId: data?.videoId ?? null, channelId, context: "linear" });
  if (!card) return null;
  return <MomentCard card={card} channelId={channelId} onDismiss={() => setDismissed(momentKey(card))} />;
}
