"use client";
import { useCallback, useMemo, useRef, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import useSWR from "swr";
import { swrFetcher } from "@/lib/api";
import { resumeAt, saveProgress } from "@/lib/tvLibrary";
import { TVPlayer } from "@/components/tv/TVPlayer";
import { TVShopPanel, TVShopTag, type TVProduct } from "@/components/tv/TVShop";
import { useTVNav } from "@/components/tv/useTVNav";

interface Video {
  id: string;
  title: string;
  hls_url: string | null;
  thumbnail_url?: string | null;
  youtube_video_id?: string | null;
  youtube_channel_title?: string | null;
  creator_name?: string | null;
  episode?: { showTitle: string; seasonNumber: number | null; episodeNumber: number | null } | null;
}

/** `?next=id,id` plays those afterwards (the rest of a season). */
export default function TVWatchPage() {
  const { videoId } = useParams<{ videoId: string }>();
  const next = (useSearchParams().get("next") ?? "").split(",").filter(Boolean);
  const router = useRouter();
  const back = useCallback(() => router.back(), [router]);
  useTVNav({ onBack: back });
  const { data, isLoading } = useSWR<{ video: Video }>(`/api/videos/${videoId}`, swrFetcher, { shouldRetryOnError: false });
  const { data: shop } = useSWR<{ products: TVProduct[] }>(`/api/videos/${videoId}/products`, swrFetcher, { shouldRetryOnError: false });
  const products = shop?.products ?? [];
  const [shopOpen, setShopOpen] = useState(false);
  const startAt = useMemo(() => resumeAt(videoId), [videoId]);
  const v = data?.video;

  const subtitle = v?.episode
    ? [v.episode.showTitle, v.episode.seasonNumber ? `S${v.episode.seasonNumber}` : null, v.episode.episodeNumber ? `E${v.episode.episodeNumber}` : null]
        .filter(Boolean)
        .join(" · ")
    : (v?.youtube_channel_title ?? v?.creator_name ?? undefined);

  const last = useRef({ pos: 0, dur: 0, saved: -100 });
  const onProgress = useCallback(
    (pos: number, dur: number) => {
      last.current.pos = pos;
      last.current.dur = dur;
      if (!v || Math.abs(pos - last.current.saved) < 10) return;
      last.current.saved = pos;
      saveProgress({ id: v.id, title: v.title, thumbnail_url: v.thumbnail_url, subtitle: subtitle ?? null, position: pos, duration: dur });
    },
    [v, subtitle]
  );

  const onEnded = useCallback(() => {
    if (v) saveProgress({ id: v.id, title: v.title, position: 0, duration: last.current.dur });
    if (next.length) {
      const rest = next.slice(1).join(",");
      router.replace(`/tv/watch/${next[0]}${rest ? `?next=${rest}` : ""}`);
    } else back();
  }, [v, next, router, back]);

  // Down opens the shop, Up closes it.
  const onKey = useCallback(
    (key: string) => {
      if (!products.length) return false;
      if (key === "ArrowDown" && !shopOpen) {
        setShopOpen(true);
        return true;
      }
      if (key === "ArrowUp" && shopOpen) {
        setShopOpen(false);
        return true;
      }
      return false;
    },
    [products.length, shopOpen]
  );

  if (isLoading) return <div className="fixed inset-0 bg-black" />;
  if (!v || (!v.youtube_video_id && !v.hls_url)) {
    return (
      <div className="fixed inset-0 grid place-items-center bg-itv-bg text-center">
        <div>
          <p className="font-display text-[3vw] font-bold">This video isn’t available</p>
          <p className="mt-[1vw] text-[1.4vw] text-itv-muted">Press Back to return.</p>
        </div>
      </div>
    );
  }
  return (
    <>
      <TVPlayer
        // TVs play our own file when there is one (smoother than YouTube's player).
        youtubeVideoId={v.hls_url ? null : v.youtube_video_id}
        hlsUrl={v.hls_url}
        mode="vod"
        title={v.title}
        subtitle={subtitle}
        startAt={startAt}
        hint={`◀ ▶ Skip 10 seconds · Select Play / Pause${next.length ? " · Next episode plays after this" : ""} · Back to exit`}
        onProgress={onProgress}
        onEnded={onEnded}
        onKey={onKey}
      />
      {products.length ? shopOpen ? <TVShopPanel products={products} videoId={videoId} /> : <TVShopTag count={products.length} /> : null}
    </>
  );
}
