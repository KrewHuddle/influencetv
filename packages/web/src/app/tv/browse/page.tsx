"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import useSWR from "swr";
import { swrFetcher } from "@/lib/api";
import { useTVNav } from "@/components/tv/useTVNav";
import { Rows, Spot, Spotlight, TallRow, TVVideo, VideoRow, tvSwr, videoSpot } from "@/components/tv/TVParts";

/** On Demand: the whole library, newest first, then by what's watched and by genre. */
export default function TVBrowsePage() {
  const router = useRouter();
  const { data: nw, isLoading } = useSWR<{ items: TVVideo[] }>("/api/browse?sort=new&limit=60&shape=wide", swrFetcher, tvSwr);
  const { data: tr } = useSWR<{ items: TVVideo[] }>("/api/browse?sort=trending&limit=20&shape=wide", swrFetcher, tvSwr);
  const { data: tl } = useSWR<{ items: TVVideo[] }>("/api/browse?sort=new&limit=30&shape=tall", swrFetcher, tvSwr);

  const latest = nw?.items ?? [];
  const popular = tr?.items ?? [];
  const shorts = tl?.items ?? [];

  const genres = useMemo(() => {
    const g = new Map<string, TVVideo[]>();
    for (const v of latest) if (v.genre?.trim()) g.set(v.genre.trim(), [...(g.get(v.genre.trim()) ?? []), v]);
    return [...g.entries()].filter(([, items]) => items.length >= 3).slice(0, 8);
  }, [latest]);

  const [spot, setSpot] = useState<Spot | null>(null);
  useEffect(() => {
    if (!spot && latest[0]) setSpot(videoSpot(latest[0]));
  }, [latest, spot]);

  const back = useCallback(() => router.push("/tv"), [router]);
  useTVNav({ onBack: back, ready: !isLoading });

  return (
    <div className="flex h-full flex-col">
      <Spotlight spot={spot} fallbackTitle={isLoading ? "Loading…" : "On Demand"} />
      <Rows>
        {latest.length > 0 ? <VideoRow eyebrow="On Demand" title="New this week." videos={latest.slice(0, 24)} onSpot={setSpot} start /> : null}
        {popular.length > 0 ? <VideoRow title="Most watched." videos={popular} onSpot={setSpot} /> : null}
        {shorts.length > 0 ? <TallRow eyebrow="Shorts and clips" title="The short version." videos={shorts} onSpot={setSpot} /> : null}
        {genres.map(([g, items]) => (
          <VideoRow key={g} title={`${g}.`} videos={items.slice(0, 24)} onSpot={setSpot} />
        ))}
        {!isLoading && latest.length === 0 && shorts.length === 0 ? (
          <p className="mt-[3vw] px-[5vw] text-[1.5vw] text-itv-muted">Nothing has been published yet. Check back soon.</p>
        ) : null}
      </Rows>
    </div>
  );
}
