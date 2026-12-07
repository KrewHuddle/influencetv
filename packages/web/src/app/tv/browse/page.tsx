"use client";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import useSWR from "swr";
import { swrFetcher } from "@/lib/api";
import { useTVNav } from "@/components/tv/useTVNav";
import { Rows, Spot, Spotlight, TallRow, TVChannel, TVVideo, VideoRow, tvSwr, videoSpot } from "@/components/tv/TVParts";

interface ByChannel {
  channels: { channel: TVChannel; items: TVVideo[] }[];
  unassigned: TVVideo[];
}

/** On Demand, organised by channel: one row per channel, in channel order. */
export default function TVBrowsePage() {
  const router = useRouter();
  const { data, isLoading } = useSWR<ByChannel>("/api/browse/by-channel?shape=wide&limit=24", swrFetcher, tvSwr);
  const { data: tl } = useSWR<{ items: TVVideo[] }>("/api/browse?sort=new&limit=30&shape=tall", swrFetcher, tvSwr);

  const groups = data?.channels ?? [];
  const other = data?.unassigned ?? [];
  const shorts = tl?.items ?? [];
  const first = groups[0]?.items[0] ?? other[0];

  const [spot, setSpot] = useState<Spot | null>(null);
  useEffect(() => {
    if (!spot && first) setSpot(videoSpot(first));
  }, [first, spot]);

  const back = useCallback(() => router.push("/tv"), [router]);
  useTVNav({ onBack: back, ready: !isLoading });

  return (
    <div className="flex h-full flex-col">
      <Spotlight spot={spot} fallbackTitle={isLoading ? "Loading…" : "On Demand"} />
      <Rows>
        {groups.map((g, i) => (
          <VideoRow
            key={g.channel.id}
            eyebrow={`CH ${String(g.channel.number ?? 0).padStart(2, "0")}${g.channel.genre ? ` · ${g.channel.genre}` : ""}`}
            title={g.channel.name}
            videos={g.items}
            onSpot={setSpot}
            start={i === 0}
          />
        ))}
        {other.length > 0 ? (
          <VideoRow eyebrow="On Demand" title="More from the network." videos={other} onSpot={setSpot} start={groups.length === 0} />
        ) : null}
        {shorts.length > 0 ? <TallRow eyebrow="Shorts and clips" title="The short version." videos={shorts} onSpot={setSpot} /> : null}
        {!isLoading && groups.length === 0 && other.length === 0 && shorts.length === 0 ? (
          <p className="mt-[3vw] px-[5vw] text-[1.5vw] text-itv-muted">Nothing has been published yet. Check back soon.</p>
        ) : null}
      </Rows>
    </div>
  );
}
