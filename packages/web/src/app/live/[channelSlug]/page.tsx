"use client";
import { FREE_ACCESS, TRANSIT_TV_URL } from "@/lib/constants";
import { useEffect } from "react";
import Link from "next/link";
import useSWR from "swr";
import { useRouter } from "next/navigation";
import { swrFetcher } from "@/lib/api";
import { Button } from "@/components/ui/Button";
import { Skeleton } from "@/components/ui/Spinner";
import { LinearPlayer } from "@/components/video/LinearPlayer";
import { AdCounter } from "@/components/ads/AdCounter";
import { ProductOverlay } from "@/components/shop/ProductOverlay";
import { HaggleOverlay } from "@/components/shop/HaggleOverlay";
import { useTuneIn } from "@/hooks/useTuneIn";
import { ShowsRow } from "@/components/shows/ShowsRow";
import { useAuth } from "@/hooks/useAuth";
import { DisplayAd, SponsorLogo } from "@/components/ads/DisplayAd";

interface Channel {
  id: string;
  name: string;
  slug: string;
  number?: number | null;
  hls_output_url: string | null;
  viewer_count?: number | null;
  mode?: "live" | "on_demand" | "playlist";
  is_feed?: boolean;
}

const kfmt = (n?: number | null) =>
  !n ? "0" : n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(n);

export default function ChannelPlayerPage({
  params,
}: {
  params: { channelSlug: string };
}) {
  const { channelSlug } = params;
  const { user } = useAuth();
  const { data, error, isLoading, mutate } = useSWR<{ channel: Channel }>(
    `/api/channels/slug/${channelSlug}`,
    swrFetcher,
    { shouldRetryOnError: false }
  );
  const channel = data?.channel;
  // An on-demand channel has no live stream: show its library instead.
  const router = useRouter();
  useEffect(() => {
    // Transit TV (a channel that fills itself) lives in its own app now.
    if (channel?.mode === "on_demand") {
      if (channel.is_feed) window.location.href = TRANSIT_TV_URL;
      else router.replace(`/browse?channel=${channel.slug}`);
    }
  }, [channel, router]);
  const { currentItem } = useTuneIn(channel?.id ?? null);
  const canChat = user && (FREE_ACCESS || user.plan !== "free");
  const { data: giving } = useSWR<{ ready: boolean }>(`/api/giving/${channelSlug}`, swrFetcher, { shouldRetryOnError: false });

  return (
    <div className="grid gap-4 px-6 py-6 lg:grid-cols-[1fr_320px]">
      <div>
        <div className="relative">
          {isLoading ? (
            <Skeleton className="aspect-video w-full" />
          ) : error ? (
            <div className="flex aspect-video flex-col items-center justify-center gap-3 border border-itv-border bg-itv-surface">
              <p className="text-sm text-itv-muted">Couldn&apos;t load channel.</p>
              <Button variant="subtle" size="sm" onClick={() => mutate()}>
                Retry
              </Button>
            </div>
          ) : channel ? (
            // Stream, scheduled YouTube title or playlist video: all joined at
            // the point the channel has reached.
            <div className="relative">
              <LinearPlayer channel={channel} />
              <AdCounter channelId={channel.id} />
            </div>
          ) : (
            <div className="grid aspect-video place-items-center border border-itv-border bg-itv-surface text-sm text-itv-faint">
              Channel offline
            </div>
          )}

          {/* top-left: channel number + show */}
          <div className="pointer-events-none absolute left-3 top-3 flex items-center gap-2 text-[11px] font-bold">
            <span className="text-itv-accent">CH {channel?.number ?? "—"}</span>
            <span className="text-itv-text">{currentItem?.title ?? channel?.name ?? channelSlug}</span>
          </div>

          {/* top-right: viewer count */}
          <div className="pointer-events-none absolute right-3 top-3 flex items-center gap-1.5 rounded-[2px] bg-black/60 px-2 py-1 text-[11px]">
            <span className="h-1.5 w-1.5 rounded-full bg-itv-accent" />
            {channel?.mode === "playlist" ? "On now" : kfmt(channel?.viewer_count)}
          </div>

          {channel && <ProductOverlay channelId={channel.id} />}
          {channel && <HaggleOverlay channelId={channel.id} />}
        </div>

        <div className="mt-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-[18px] font-black">{channel?.name ?? channelSlug}</h1>
            <div className="flex items-center gap-3">
              {giving?.ready && (
                <Link href={`/give/${channelSlug}`}>
                  <Button size="sm">Give</Button>
                </Link>
              )}
              <SponsorLogo channel={channelSlug} />
            </div>
          </div>
          <p className="text-sm text-itv-muted">{currentItem?.title ?? "—"}</p>
        </div>
        <DisplayAd placement="leaderboard" channel={channelSlug} className="mt-6" />
        <ShowsRow channel={channelSlug} eyebrow="On demand" title={`Shows from ${channel?.name ?? "this channel"}.`} />
      </div>

      {/* chat panel */}
      <aside className="flex h-full flex-col border-l border-itv-border bg-itv-bg lg:min-h-[420px]">
        <h2 className="border-b border-itv-border px-4 py-3 text-[13px] font-extrabold">Live Chat</h2>
        {canChat ? (
          <>
            <div className="flex-1 overflow-y-auto px-4 py-3" />
            <div className="border-t border-itv-border p-3">
              <input
                disabled
                placeholder="Chat coming soon"
                className="w-full bg-itv-surface2 px-3 py-2 text-sm text-itv-text outline-none placeholder:text-itv-faint disabled:opacity-60"
              />
            </div>
          </>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
            <p className="text-sm text-itv-muted">Sign in to join the chat.</p>
            <Link
              href="/login"
              className="bg-itv-accent px-4 py-2 text-[11px] font-extrabold uppercase tracking-[1px] text-itv-on-accent"
            >
              Sign in
            </Link>
          </div>
        )}
      </aside>
    </div>
  );
}
