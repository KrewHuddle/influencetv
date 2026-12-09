"use client";
import { useState } from "react";
import useSWR from "swr";
import { swrFetcher } from "@/lib/api";
import { formatDuration } from "@/lib/constants";
import { LinearPlayer } from "@/components/video/LinearPlayer";
import { VideoPlayer } from "@/components/video/VideoPlayer";
import { YouTubePlayer } from "@/components/video/YouTubePlayer";
import { Spinner } from "@/components/ui/Spinner";

interface EmbedChannel {
  id: string;
  name: string;
  slug: string;
  mode: "live" | "on_demand" | "playlist";
  description: string | null;
  artwork_url: string | null;
  banner_url: string | null;
  hls_output_url: string | null;
}
interface Title { id: string; title: string; thumbnail_url: string | null; duration_seconds: number | null }
interface Playable { id: string; title: string; hls_url: string | null; youtube_video_id: string | null; thumbnail_url: string | null }

const swr = { shouldRetryOnError: false, revalidateOnFocus: false } as const;

// A channel's player and library, made to sit inside the owner's own website
// (Influence TV Embed). Only the websites the owner lists may show it.
export default function EmbedPage({ params }: { params: { slug: string } }) {
  const { data, error } = useSWR<{ channel: EmbedChannel }>(`/api/whitelabel/embed/${params.slug}`, swrFetcher, swr);
  const ch = data?.channel;
  const { data: lib } = useSWR<{ items: Title[] }>(ch ? `/api/browse?sort=new&limit=48&channel=${encodeURIComponent(ch.slug)}` : null, swrFetcher, swr);
  const [picked, setPicked] = useState<string | null>(null);
  const items = lib?.items ?? [];
  // On-demand channels open on their newest title; live and playlist ones on the channel.
  const playingId = picked ?? (ch?.mode === "on_demand" ? items[0]?.id ?? null : null);
  const { data: vid } = useSWR<{ video: Playable }>(playingId ? `/api/videos/${playingId}` : null, swrFetcher, swr);

  if (error) {
    return <div className="grid min-h-[240px] place-items-center bg-black p-6 text-center text-[14px] text-itv-muted">This channel isn&rsquo;t available here right now.</div>;
  }
  if (!ch) return <div className="grid min-h-[240px] place-items-center bg-black"><Spinner /></div>;

  const v = vid?.video;
  return (
    <div className="min-h-screen bg-itv-bg text-itv-text">
      <div className="relative bg-black">
        {playingId && v ? (
          v.youtube_video_id ? (
            <YouTubePlayer key={v.id} youtubeVideoId={v.youtube_video_id} title={v.title} autoPlay />
          ) : v.hls_url ? (
            <VideoPlayer key={v.id} hlsUrl={v.hls_url} posterUrl={v.thumbnail_url ?? undefined} vodVideoId={v.id} />
          ) : null
        ) : ch.mode !== "on_demand" ? (
          <LinearPlayer channel={ch} />
        ) : (
          <div className="grid aspect-video place-items-center text-[13px] text-itv-muted">Nothing to watch yet.</div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3 px-4 py-3">
        <p className="text-[15px] font-bold">{playingId && v ? v.title : ch.name}</p>
        {picked && ch.mode !== "on_demand" ? (
          <button onClick={() => setPicked(null)} className="border border-itv-border px-3 py-1 text-[12px] font-bold hover:border-itv-muted">
            ● Back to the channel
          </button>
        ) : null}
        <a href={`https://influencetvnetwork.com/live/${ch.slug}`} target="_blank" rel="noopener" className="ml-auto text-[11px] text-itv-faint hover:text-itv-muted">
          Powered by Influence TV
        </a>
      </div>

      {items.length ? (
        <div className="grid grid-cols-2 gap-3 px-4 pb-6 sm:grid-cols-3 lg:grid-cols-4">
          {items.map((t) => (
            <button key={t.id} onClick={() => { setPicked(t.id); window.scrollTo({ top: 0, behavior: "smooth" }); }} className={`text-left ${t.id === playingId ? "opacity-60" : ""}`}>
              <div className="relative aspect-video overflow-hidden bg-itv-surface2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={t.thumbnail_url || "/placeholder.svg"} alt="" loading="lazy" className="h-full w-full object-cover" />
                {t.duration_seconds ? <span className="absolute bottom-1 right-1 bg-black/75 px-1 text-[10px]">{formatDuration(t.duration_seconds)}</span> : null}
              </div>
              <p className="mt-1.5 line-clamp-2 text-[12px] font-semibold">{t.title}</p>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
