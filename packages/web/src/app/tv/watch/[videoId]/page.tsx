"use client";
import { useCallback } from "react";
import { useParams, useRouter } from "next/navigation";
import useSWR from "swr";
import { swrFetcher } from "@/lib/api";
import { TVPlayer } from "@/components/tv/TVPlayer";
import { useTVNav } from "@/components/tv/useTVNav";

interface Video {
  id: string;
  title: string;
  hls_url: string | null;
  youtube_video_id?: string | null;
  youtube_channel_title?: string | null;
  creator_name?: string | null;
}

export default function TVWatchPage() {
  const { videoId } = useParams<{ videoId: string }>();
  const router = useRouter();
  const back = useCallback(() => router.back(), [router]);
  useTVNav({ onBack: back });
  const { data, isLoading } = useSWR<{ video: Video }>(`/api/videos/${videoId}`, swrFetcher, { shouldRetryOnError: false });
  const v = data?.video;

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
    <TVPlayer
      youtubeVideoId={v.youtube_video_id}
      hlsUrl={v.hls_url}
      mode="vod"
      title={v.title}
      subtitle={v.youtube_channel_title ?? v.creator_name ?? undefined}
      hint="◀ ▶ Skip 10 seconds · Select Play / Pause · Back to exit"
      onEnded={back}
    />
  );
}
