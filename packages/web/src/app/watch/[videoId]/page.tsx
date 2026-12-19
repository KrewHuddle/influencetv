"use client";
import { useMemo, useState } from "react";
import useSWR from "swr";
import Link from "next/link";
import { ChevronRight, ShoppingBag, X } from "lucide-react";
import { swrFetcher } from "@/lib/api";
import { VideoPlayer } from "@/components/video/VideoPlayer";
import { YouTubePlayer } from "@/components/video/YouTubePlayer";
import { Button } from "@/components/ui/Button";
import { Skeleton } from "@/components/ui/Spinner";
import { useToast } from "@/components/ui/Toast";
import { formatCount } from "@/lib/constants";
import { useCartStore } from "@/store/cartStore";
import { useProductPanel } from "@/store/productPanelStore";
import { DisplayAd } from "@/components/ads/DisplayAd";
import { MomentCard } from "@/components/shop/MomentCard";
import { momentKey, recordCardClick, retailerUrl, useCardView, useVideoMoments, type Moment } from "@/lib/productCards";

interface Video {
  id: string;
  title: string;
  description?: string | null;
  hls_url: string | null;
  youtube_video_id?: string | null;
  youtube_channel_title?: string | null;
  thumbnail_url?: string | null;
  creator_name?: string | null;
  view_count?: number | null;
  episode?: Episode | null;
}
interface EpisodeRef {
  id: string;
  title: string | null;
  thumbnail_url: string | null;
  duration_seconds: number | null;
  season_number: number | null;
  episode_number: number | null;
}
interface Episode {
  showTitle: string;
  showSlug: string;
  seasonNumber: number | null;
  seasonTitle: string | null;
  episodeNumber: number | null;
  previous: EpisodeRef | null;
  next: EpisodeRef | null;
  season: EpisodeRef[];
}
const epLabel = (season: number | null, ep: number | null) =>
  [season ? `S${season}` : null, ep ? `E${ep}` : null].filter(Boolean).join(" ");
export default function WatchPage({ params }: { params: { videoId: string } }) {
  const { videoId } = params;
  const { toast } = useToast();
  const add = useCartStore((s) => s.add);
  const openPanel = useProductPanel((s) => s.open);
  const [t, setT] = useState(0);
  const [dismissed, setDismissed] = useState<string | null>(null);

  const { data, isLoading } = useSWR<{ video: Video }>(`/api/videos/${videoId}`, swrFetcher, { shouldRetryOnError: false });
  const video = data?.video;
  // Product cards: set by hand or placed automatically, up for a few seconds each.
  const { moments, active } = useVideoMoments(videoId, t, dismissed);
  useCardView(active, { videoId, context: "vod" });
  const products = useMemo(() => {
    const seen = new Set<string>();
    return moments.filter((m) => (seen.has(m.productId) ? false : (seen.add(m.productId), true)));
  }, [moments]);

  const addToCart = (p: Moment) => {
    recordCardClick(p);
    add({ productId: p.productId, title: p.title, priceCents: p.priceCents, quantity: 1, thumbnail: p.thumbnailUrl });
    toast({ title: "Added to cart" });
  };

  const shareVideo = async () => {
    const url = window.location.href;
    const title = video?.title ?? "Influence TV";
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title, url });
      } catch {
        // user dismissed the share sheet
      }
      return;
    }
    await navigator.clipboard.writeText(url);
    toast({ title: "Link copied" });
  };

  return (
    <div className="mx-auto max-w-5xl px-6 py-6">
      <div className="relative">
        {isLoading ? (
          <Skeleton className="aspect-video w-full" />
        ) : video?.youtube_video_id ? (
          <YouTubePlayer youtubeVideoId={video.youtube_video_id} title={video.title} />
        ) : video?.hls_url ? (
          <VideoPlayer hlsUrl={video.hls_url} posterUrl={video.thumbnail_url ?? undefined} autoPlay={false} vodVideoId={video.id} onTimeUpdate={setT} />
        ) : (
          <div className="grid aspect-video place-items-center border border-itv-border bg-itv-surface text-sm text-itv-faint">
            Video unavailable
          </div>
        )}

        {/* time-synced shoppable card: the video keeps playing */}
        {active && <MomentCard card={active} videoId={videoId} onDismiss={() => setDismissed(momentKey(active))} />}
      </div>

      <div className="mt-4">
        {video?.episode ? (
          <div className="mb-2 flex flex-wrap items-center gap-3">
            <Link href={`/shows/${video.episode.showSlug}`} className="text-[13px] font-bold text-itv-accent hover:underline">
              {video.episode.showTitle}
            </Link>
            {epLabel(video.episode.seasonNumber, video.episode.episodeNumber) ? (
              <span className="text-[12px] font-semibold text-itv-muted">{epLabel(video.episode.seasonNumber, video.episode.episodeNumber)}</span>
            ) : null}
            {video.episode.next ? (
              <Link
                href={`/watch/${video.episode.next.id}`}
                className="ml-auto inline-flex items-center gap-1 border border-itv-border px-3 py-1.5 text-[12px] font-bold hover:border-itv-muted"
              >
                Next episode{epLabel(video.episode.next.season_number, video.episode.next.episode_number) ? ` · ${epLabel(video.episode.next.season_number, video.episode.next.episode_number)}` : ""}
                <ChevronRight size={14} />
              </Link>
            ) : null}
          </div>
        ) : null}
        <h1 className="text-2xl font-black">{video?.title ?? "Untitled"}</h1>
        <p className="mt-1 text-sm text-itv-muted">{video?.youtube_channel_title ?? video?.creator_name ?? "Influence TV"} · {formatCount(video?.view_count)} views{video?.youtube_video_id ? " · via YouTube" : ""}</p>
        <div className="mt-3 flex gap-2">
          <Button variant="ghost" className="text-xs" onClick={shareVideo}>Share</Button>
        </div>
        {video?.description && <p className="mt-4 whitespace-pre-line text-sm text-itv-text">{video.description}</p>}
      </div>
      <DisplayAd placement="rectangle" className="mt-8" />

      {video?.episode && video.episode.season.length > 1 ? (
        <section className="mt-8">
          <h2 className="mb-3 text-[13px] font-extrabold">
            {video.episode.seasonNumber
              ? `Season ${video.episode.seasonNumber}${video.episode.seasonTitle ? `: ${video.episode.seasonTitle}` : ""}`
              : "Episodes"}
          </h2>
          <div className="[scrollbar-width:none] [&::-webkit-scrollbar]:hidden flex gap-3 overflow-x-auto pb-2">
            {video.episode.season.map((e) => (
              <Link
                key={e.id}
                href={`/watch/${e.id}`}
                aria-current={e.id === video.id ? "true" : undefined}
                className={`w-[220px] shrink-0 border ${e.id === video.id ? "border-itv-accent" : "border-itv-border hover:border-itv-muted"}`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={e.thumbnail_url || "/placeholder.svg"} alt="" loading="lazy" className="aspect-video w-full object-cover" />
                <p className="line-clamp-2 p-2 text-[12px] font-semibold">
                  {e.episode_number ? `${e.episode_number}. ` : ""}
                  {e.title ?? "Episode"}
                </p>
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      {/* shop-this-video rail */}
      {products.length > 0 && (
        <section className="mt-8">
          <h2 className="mb-3 flex items-center gap-2 text-[13px] font-extrabold">
            <ShoppingBag size={15} className="text-itv-accent" /> Shop this video
          </h2>
          <div className="[scrollbar-width:none] [&::-webkit-scrollbar]:hidden flex gap-3 overflow-x-auto pb-2">
            {products.map((p) => (
              <div key={p.productId} className="w-[140px] shrink-0 border border-itv-border bg-itv-surface">
                <button className="block w-full" aria-label={`See ${p.title}`} onClick={() => { recordCardClick(p); openPanel(p.productId, { videoId, promotionId: p.promotionId }); }}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p.thumbnailUrl || "/placeholder.svg"} alt="" loading="lazy" className="h-[100px] w-full bg-itv-bg object-contain" />
                </button>
                <div className="p-2">
                  {p.sponsored ? <p className="text-[9px] font-bold uppercase tracking-wide text-itv-faint">Sponsored</p> : null}
                  <p className="line-clamp-1 text-[12px] font-bold">{p.title}</p>
                  <p className="text-[12px] font-bold text-itv-accent">
                    {p.kind === "affiliate" && !p.priceCents ? `At ${p.retailer || "the retailer"}` : `$${(p.priceCents / 100).toFixed(2)}`}
                  </p>
                  {p.kind === "affiliate" ? (
                    <a href={retailerUrl(p, { videoId })} target="_blank" rel="noopener sponsored" onClick={() => recordCardClick(p)} className="mt-1.5 block w-full bg-itv-accent py-2 text-center text-xs font-extrabold uppercase tracking-[1px] text-itv-on-accent">Buy</a>
                  ) : (
                    <button onClick={() => addToCart(p)} className="mt-1.5 w-full bg-itv-accent py-2 text-xs font-extrabold uppercase tracking-[1px] text-itv-on-accent">Add to cart</button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
