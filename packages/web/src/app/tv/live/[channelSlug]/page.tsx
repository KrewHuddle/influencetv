"use client";
import { useCallback, useEffect } from "react";
import { useParams, useRouter } from "next/navigation";
import useSWR, { useSWRConfig } from "swr";
import { swrFetcher } from "@/lib/api";
import { useTuneIn, type NowPlaying } from "@/hooks/useTuneIn";
import { usePlaylistBreak } from "@/components/video/LinearPlayer";
import { fireAdBeacon } from "@/components/video/VideoPlayer";
import { TVPlayer } from "@/components/tv/TVPlayer";
import { useTVNav } from "@/components/tv/useTVNav";
import { TVAuctionTag, TVBuyTag, TVGiveTag, TVGiveawayTag, TVMomentTag, type TVAuction, type TVProduct } from "@/components/tv/TVShop";
import { useCardView, type Moment } from "@/lib/productCards";
import { useWatchBeatTicks } from "@/lib/watchBeat";
import { AdCounter } from "@/components/ads/AdCounter";

interface Channel {
  id: string;
  name: string;
  slug: string;
  number?: number | null;
  status?: string;
  hls_output_url?: string | null;
  current_show?: string | null;
  mode?: "live" | "on_demand" | "playlist";
}

export default function TVLivePage() {
  const { channelSlug } = useParams<{ channelSlug: string }>();
  const router = useRouter();
  const { mutate } = useSWRConfig();
  const back = useCallback(() => (window.history.length > 1 ? router.back() : router.push("/tv")), [router]);
  useTVNav({ onBack: back });

  const { data: chData, isLoading } = useSWR<{ channel: Channel }>(`/api/channels/slug/${channelSlug}`, swrFetcher, { shouldRetryOnError: false });
  const { data: all } = useSWR<{ channels: Channel[] }>("/api/channels", swrFetcher, { shouldRetryOnError: false });
  const channel = chData?.channel;
  const { data: giving } = useSWR<{ ready: boolean }>(`/api/giving/${channelSlug}`, swrFetcher, { shouldRetryOnError: false });
  // What's for sale now: a live auction, a host's pinned product, or the
  // products tagged on what is airing ("scan to buy").
  const { data: shopping } = useSWR<{
    videoId: string | null;
    products: TVProduct[];
    pinned?: { productId: string; title: string; price: number; thumbnail?: string | null } | null;
    auction?: TVAuction | null;
    flash?: { productId: string; title: string; priceCents: number; endsAt: string } | null;
    giveaway?: { title: string; endsAt: string; enterUrl: string } | null;
    card?: Moment | null;
  }>(channel?.id ? `/api/channels/${channel.id}/now-shopping` : null, swrFetcher, { refreshInterval: 10_000, shouldRetryOnError: false });
  const auction = shopping?.auction ?? null;
  const buy: TVProduct | undefined = shopping?.flash
    ? { product_id: shopping.flash.productId, title: `⚡ ${shopping.flash.title}`, base_price_cents: shopping.flash.priceCents }
    : shopping?.pinned
    ? { product_id: shopping.pinned.productId, title: shopping.pinned.title, base_price_cents: shopping.pinned.price, thumbnail_url: shopping.pinned.thumbnail }
    : undefined;
  // Otherwise, the product card up at this moment of what's airing.
  const card = !buy && !shopping?.auction ? shopping?.card ?? null : null;
  useCardView(card, { videoId: shopping?.videoId ?? null, channelId: channel?.id ?? null, context: "linear" });
  const markPlaying = useWatchBeatTicks(channel?.id ? { kind: "live", channelId: channel.id } : null);
  // joinSeconds is fixed once per programme, or each poll's later offset would
  // restart the player.
  const { currentItem, itemKey, joinSeconds } = useTuneIn(channel?.id ?? null);
  const yt = currentItem?.youtubeVideoId ?? null;
  const isPlaylist = channel?.mode === "playlist";

  // Up/Down: next or previous channel that has something on.
  const surf = useCallback(
    (key: string) => {
      if (key !== "ArrowUp" && key !== "ArrowDown") return false;
      const list = (all?.channels ?? []).filter((c) => c.mode !== "on_demand" && (c.current_show || c.hls_output_url));
      if (list.length < 2 || !channel) return false;
      const at = list.findIndex((c) => c.id === channel.id);
      const next = list[(Math.max(at, 0) + (key === "ArrowUp" ? 1 : -1) + list.length) % list.length];
      router.replace(`/tv/live/${next.slug}`);
      return true;
    },
    [all, channel, router]
  );

  const refresh = useCallback(() => {
    if (channel) void mutate(`/api/channels/${channel.id}/now-playing`);
  }, [channel, mutate]);

  if (isLoading) return <div className="fixed inset-0 bg-black" />;

  const hint = "▲ ▼ Change channel · Back to exit";
  if (channel && isPlaylist && currentItem?.adBreak) {
    return <TVBreak key={itemKey} channel={channel} item={currentItem} onDone={refresh} onKey={surf} hint={hint} />;
  }
  const playlistVideo = isPlaylist && !yt ? (currentItem?.hlsUrl ?? null) : null;
  const streamOn = isPlaylist ? Boolean(playlistVideo) : Boolean(channel?.hls_output_url && channel.status === "active");
  if (!channel || (!yt && !streamOn)) {
    return (
      <div className="fixed inset-0 grid place-items-center bg-itv-bg text-center">
        <div>
          <p className="itv-eyebrow text-[1.1vw]">{channel ? `CH ${channel.number ?? ""}` : "Live TV"}</p>
          <p className="mt-[0.6vw] font-display text-[4vw] font-bold leading-none">{channel?.name ?? "Channel unavailable"}</p>
          <p className="mt-[1.2vw] text-[1.5vw] text-itv-muted">{channel ? "This channel is off air right now." : "We couldn’t load this channel."}</p>
          <p className="mt-[0.6vw] text-[1.2vw] text-itv-faint">▲ ▼ Change channel · Back to exit</p>
          <KeyCatcher onKey={surf} />
        </div>
      </div>
    );
  }

  return (
    <>
    <TVPlayer
      key={isPlaylist ? itemKey : undefined}
      youtubeVideoId={yt}
      hlsUrl={yt ? null : (playlistVideo ?? channel.hls_output_url)}
      mode="live"
      clock={Boolean(playlistVideo)}
      title={currentItem?.title ?? channel.current_show ?? channel.name}
      subtitle={`CH ${channel.number ?? ""} · ${channel.name}`}
      startAt={yt || playlistVideo ? joinSeconds : 0}
      hint={isPlaylist ? hint : "▲ ▼ Change channel · Select Pause · Back to exit"}
      onKey={surf}
      onEnded={refresh}
      onProgress={() => markPlaying()}
    />
    <AdCounter channelId={channel.id} tv />
    {giving?.ready && <TVGiveTag slug={channel.slug} name={channel.name} />}
    {auction ? (
      <TVAuctionTag auction={auction} />
    ) : buy ? (
      <TVBuyTag product={buy} videoId={shopping?.pinned || shopping?.flash ? null : shopping?.videoId} channelId={channel.id} />
    ) : card ? (
      <TVMomentTag card={card} channelId={channel.id} />
    ) : null}
    {shopping?.giveaway && <TVGiveawayTag title={shopping.giveaway.title} enterUrl={shopping.giveaway.enterUrl} />}
    </>
  );
}

/** The break between two playlist videos on TV: ads if any, then "up next". */
function TVBreak({ channel, item, onDone, onKey, hint }: { channel: Channel; item: NowPlaying; onDone: () => void; onKey: (key: string) => boolean; hint: string }) {
  const { ad, adKey, left, adEnded } = usePlaylistBreak(channel.id, item, onDone);
  if (ad) {
    return (
      <TVPlayer
        key={adKey}
        hlsUrl={ad.hlsUrl}
        mode="live"
        clock
        title={ad.advertiserName ? `Ad · ${ad.advertiserName}` : "Ad"}
        subtitle={`CH ${channel.number ?? ""} · ${channel.name}`}
        hint={hint}
        onKey={onKey}
        onEnded={adEnded}
        onPlaying={() => fireAdBeacon(ad.beaconUrl)}
      />
    );
  }
  return (
    <div className="fixed inset-0 grid place-items-center bg-itv-bg text-center">
      <div>
        <p className="itv-eyebrow text-[1.1vw]">Up next on {channel.name}</p>
        <p className="mt-[0.6vw] font-display text-[4vw] font-bold leading-none">{item.nextTitle}</p>
        <p className="mt-[1.2vw] text-[1.5vw] text-itv-muted">Starts in {left}s</p>
        <p className="mt-[0.6vw] text-[1.2vw] text-itv-faint">{hint}</p>
        <KeyCatcher onKey={onKey} />
      </div>
    </div>
  );
}

/** Lets Up/Down change channel from the off-air card too. */
function KeyCatcher({ onKey }: { onKey: (key: string) => boolean }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (onKey(e.key)) e.preventDefault();
    };
    window.addEventListener("keydown", h, true);
    return () => window.removeEventListener("keydown", h, true);
  }, [onKey]);
  return null;
}
