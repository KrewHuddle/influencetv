"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import { TVPlayer } from "@/components/tv/TVPlayer";
import { useTVNav } from "@/components/tv/useTVNav";

interface FeedItem {
  id: string;
  title: string;
  hls_url: string | null;
  youtube_video_id?: string | null;
  show_title?: string | null;
  season_number?: number | null;
  episode_number?: number | null;
  from_channel_name?: string | null;
}
interface Feed {
  channel: { name: string };
  items: FeedItem[];
  nextOffset: number | null;
}

const SLUG = "transit-tv";
const PAGE = 20;

/** Transit TV: short videos back to back. Down = next, Up = previous. */
export default function TVTransitPage() {
  const router = useRouter();
  const back = useCallback(() => router.back(), [router]);
  useTVNav({ onBack: back });
  const [items, setItems] = useState<FeedItem[]>([]);
  const [name, setName] = useState("Transit TV");
  const [index, setIndex] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const next = useRef<number | null>(0);
  const busy = useRef(false);

  const loadMore = useCallback(async () => {
    if (busy.current || next.current === null) return;
    busy.current = true;
    try {
      const { data } = await api.get<{ data: Feed }>(`/api/channels/slug/${SLUG}/feed?offset=${next.current}&limit=${PAGE}`);
      next.current = data.data.nextOffset;
      setName(data.data.channel?.name ?? "Transit TV");
      const fresh = (data.data.items ?? []).filter((i) => i.hls_url || i.youtube_video_id);
      setItems((prev) => {
        const seen = new Set(prev.map((i) => i.id));
        return [...prev, ...fresh.filter((i) => !seen.has(i.id))];
      });
    } catch {
      next.current = null;
    } finally {
      busy.current = false;
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void loadMore();
  }, [loadMore]);
  useEffect(() => {
    if (items.length && index >= items.length - 3) void loadMore();
  }, [index, items.length, loadMore]);

  const step = useCallback(
    (d: number) =>
      setIndex((i) => {
        const n = i + d;
        if (n < 0) return 0;
        if (n >= items.length) return next.current === null ? 0 : i;
        return n;
      }),
    [items.length]
  );
  const onKey = useCallback(
    (key: string) => {
      if (key === "ArrowDown") step(1);
      else if (key === "ArrowUp") step(-1);
      else return false;
      return true;
    },
    [step]
  );

  if (!loaded) return <div className="fixed inset-0 bg-black" />;
  const item = items[index];
  if (!item) {
    return (
      <div className="fixed inset-0 grid place-items-center bg-itv-bg text-center">
        <div>
          <p className="font-display text-[3vw] font-bold">{name}</p>
          <p className="mt-[1vw] text-[1.4vw] text-itv-muted">Nothing in the feed yet. Press Back to return.</p>
        </div>
      </div>
    );
  }
  const ep = [item.season_number ? `S${item.season_number}` : null, item.episode_number ? `E${item.episode_number}` : null].filter(Boolean).join(" · ");
  return (
    <TVPlayer
      key={item.id}
      youtubeVideoId={item.youtube_video_id && !item.hls_url ? item.youtube_video_id : null}
      hlsUrl={item.hls_url}
      mode="vod"
      title={item.title}
      subtitle={item.show_title ? [item.show_title, ep].filter(Boolean).join(" · ") : (item.from_channel_name ?? name)}
      hint="▲ ▼ Previous / Next · Select Play / Pause · Back to exit"
      onEnded={() => step(1)}
      // A video that won't play: move on to the next after a moment.
      onError={() => setTimeout(() => step(1), 3000)}
      onKey={onKey}
    />
  );
}
