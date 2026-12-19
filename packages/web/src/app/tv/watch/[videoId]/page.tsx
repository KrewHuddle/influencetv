"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import useSWR from "swr";
import { apiGet, swrFetcher } from "@/lib/api";
import { useWatchBeatTicks } from "@/lib/watchBeat";
import { fireAdBeacon } from "@/components/video/VideoPlayer";
import { resumeAt, saveProgress } from "@/lib/tvLibrary";
import { TVPlayer } from "@/components/tv/TVPlayer";
import { TVShopPanel, TVShopTag, type TVProduct, TVMomentTag } from "@/components/tv/TVShop";
import { useCardView, useVideoMoments } from "@/lib/productCards";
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

interface VodAd {
  hlsUrl: string | null;
  durationSeconds?: number | null;
  advertiserName?: string | null;
  beaconUrl?: string | null;
}
interface AdBreak {
  ads: VodAd[];
  idx: number;
  /** Where the show picks up after the break. */
  resumeAt: number;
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
  const firstStart = useMemo(() => resumeAt(videoId), [videoId]);
  const [startAt, setStartAt] = useState(firstStart);
  const v = data?.video;
  const markPlaying = useWatchBeatTicks({ kind: "vod", videoId });
  // Product cards at their moments (scan to buy), while the show keeps playing.
  const [pos, setPos] = useState(0);
  const { active: card } = useVideoMoments(videoId, pos);
  useCardView(card, { videoId, context: "vod" });

  // Tubi-style ad breaks on our own uploaded videos: a pod before the show
  // and one at each natural pause. YouTube titles don't get our ads.
  const [adBreak, setAdBreak] = useState<AdBreak | null>(null);
  const [contentKey, setContentKey] = useState(0);
  const [adsResolved, setAdsResolved] = useState(false);
  const midrolls = useRef<Array<{ atSeconds: number; ads: VodAd[] }>>([]);
  const hasFile = Boolean(v?.hls_url);
  useEffect(() => {
    if (!data) return;
    if (!hasFile) {
      setAdsResolved(true);
      return;
    }
    let cancelled = false;
    apiGet<{ preroll?: VodAd | null; prerollPod?: VodAd[]; midrolls?: Array<{ atSeconds: number; ads: VodAd[] }> }>(
      `/api/ads/vod?videoId=${videoId}&count=play`
    )
      .then((r) => {
        if (cancelled) return;
        const first = (r.prerollPod?.length ? r.prerollPod : r.preroll ? [r.preroll] : []).filter((a) => a.hlsUrl);
        midrolls.current = (r.midrolls ?? [])
          .map((m) => ({ atSeconds: m.atSeconds, ads: m.ads.filter((a) => a.hlsUrl) }))
          .filter((m) => m.ads.length && m.atSeconds > firstStart + 5);
        if (first.length) setAdBreak({ ads: first, idx: 0, resumeAt: firstStart });
      })
      .catch(() => undefined)
      .finally(() => !cancelled && setAdsResolved(true));
    return () => {
      cancelled = true;
    };
  }, [data, hasFile, videoId, firstStart]);
  const breakRef = useRef<AdBreak | null>(null);
  breakRef.current = adBreak;
  const nextAd = useCallback(() => {
    const b = breakRef.current;
    if (!b) return;
    if (b.idx + 1 < b.ads.length) {
      setAdBreak({ ...b, idx: b.idx + 1 });
      return;
    }
    setAdBreak(null);
    setStartAt(b.resumeAt);
    setContentKey((k) => k + 1);
  }, []);

  const subtitle = v?.episode
    ? [v.episode.showTitle, v.episode.seasonNumber ? `S${v.episode.seasonNumber}` : null, v.episode.episodeNumber ? `E${v.episode.episodeNumber}` : null]
        .filter(Boolean)
        .join(" · ")
    : (v?.youtube_channel_title ?? v?.creator_name ?? undefined);

  const last = useRef({ pos: 0, dur: 0, saved: -100 });
  const onProgress = useCallback(
    (pos: number, dur: number) => {
      markPlaying(pos, dur);
      setPos(Math.floor(pos));
      // A mid-roll break is due: stop here and play it.
      const due = midrolls.current.filter((m) => pos >= m.atSeconds);
      if (due.length) {
        midrolls.current = midrolls.current.filter((m) => pos < m.atSeconds);
        setAdBreak({ ads: due[due.length - 1].ads, idx: 0, resumeAt: pos });
      }
      last.current.pos = pos;
      last.current.dur = dur;
      if (!v || Math.abs(pos - last.current.saved) < 10) return;
      last.current.saved = pos;
      saveProgress({ id: v.id, title: v.title, thumbnail_url: v.thumbnail_url, subtitle: subtitle ?? null, position: pos, duration: dur });
    },
    [v, subtitle, markPlaying]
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

  if (isLoading || (data && !adsResolved)) return <div className="fixed inset-0 bg-black" />;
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
  const ad = adBreak ? adBreak.ads[adBreak.idx] : null;
  if (adBreak && ad?.hlsUrl) {
    return (
      <>
        <TVPlayer
          key={`ad:${adBreak.resumeAt}:${adBreak.idx}`}
          hlsUrl={ad.hlsUrl}
          mode="live"
          clock
          title={ad.advertiserName ? `Ad · ${ad.advertiserName}` : "Ad"}
          subtitle={v.title}
          hint={`Ad ${adBreak.idx + 1} of ${adBreak.ads.length} · Your video starts after the break`}
          onPlaying={() => fireAdBeacon(ad.beaconUrl)}
          onEnded={nextAd}
          onError={nextAd}
        />
        <div className="pointer-events-none fixed right-[3vw] top-[3vw] z-30 bg-black/80 px-[1vw] py-[0.5vw] text-[1.3vw] font-bold">
          Ad {adBreak.idx + 1} of {adBreak.ads.length}
        </div>
      </>
    );
  }

  return (
    <>
      <TVPlayer
        key={`content:${contentKey}`}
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
      {shopOpen && products.length ? (
        <TVShopPanel products={products} videoId={videoId} />
      ) : card ? (
        <TVMomentTag card={card} videoId={videoId} />
      ) : products.length ? (
        <TVShopTag count={products.length} />
      ) : null}
    </>
  );
}
