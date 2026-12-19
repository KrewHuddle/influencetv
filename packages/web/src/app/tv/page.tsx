"use client";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import useSWR from "swr";
import { swrFetcher } from "@/lib/api";
import { exitTVApp, useTVNav } from "@/components/tv/useTVNav";
import { ChannelRow, EventsRow, HaggleRow, LiveRow, ResumeRow, Rows, ShowRow, ShowsRow, Spot, Spotlight, TallRow, TVChannel, TVShow, TVVideo, VideoRow, tvSwr, videoSpot, type TVHaggle } from "@/components/tv/TVParts";
import { continueWatching, type RecentVideo } from "@/lib/tvLibrary";

/**
 * TV home. Same sections, wording and order as the website's home page:
 * the headliner and latest episodes, the short version, the live channels,
 * then the channel posters.
 */
export default function TVHomePage() {
  const { data: ch, isLoading: l1 } = useSWR<{ channels: TVChannel[] }>("/api/channels", swrFetcher, { ...tvSwr, refreshInterval: 60_000 });
  const { data: nw, isLoading: l2 } = useSWR<{ items: TVVideo[] }>("/api/browse?sort=new&limit=24&shape=wide", swrFetcher, tvSwr);
  const { data: tl } = useSWR<{ items: TVVideo[] }>("/api/browse?sort=new&limit=12&shape=tall", swrFetcher, tvSwr);
  const { data: showList } = useSWR<TVShow[]>("/api/shows?limit=20", swrFetcher, tvSwr);
  const shows = showList ?? [];
  const { data: haggle } = useSWR<TVHaggle>("/api/shop/home-promo", swrFetcher, { ...tvSwr, refreshInterval: 60_000 });
  const [resume, setResume] = useState<RecentVideo[]>([]);
  useEffect(() => setResume(continueWatching()), []);

  const all = ch?.channels ?? [];
  const main = all.find((c) => c.is_main);
  const channels = all.filter((c) => c.mode !== "on_demand");
  const onDemand = all.filter((c) => c.mode === "on_demand");

  // Opening the app lands on the main channel, already playing. Back from
  // there returns here, and it only happens once per app launch.
  const router = useRouter();
  useEffect(() => {
    if (!main) return;
    try {
      if (sessionStorage.getItem("itv.tv.opened")) return;
      sessionStorage.setItem("itv.tv.opened", "1");
    } catch {
      return; // no storage: don't risk bouncing back here on every visit
    }
    router.push(`/tv/live/${main.slug}`);
  }, [main, router]);
  const latest = nw?.items ?? [];
  const shorts = tl?.items ?? [];
  const loading = l1 || l2;

  const [spot, setSpot] = useState<Spot | null>(null);
  useEffect(() => {
    if (!spot && latest[0]) setSpot(videoSpot(latest[0], true));
  }, [latest, spot]);

  const exit = useCallback(() => exitTVApp(), []);
  useTVNav({ onBack: exit, ready: !loading });

  const empty = !loading && channels.length === 0 && latest.length === 0;
  const count = `${channels.length} ${channels.length === 1 ? "channel" : "channels"}`;

  return (
    <div className="flex h-full flex-col">
      <Spotlight spot={spot} fallbackTitle={loading ? "Loading…" : "Influence TV Network"} />
      <Rows>
        {resume.length > 0 ? <ResumeRow eyebrow="Pick up where you left off" title="Continue watching." items={resume} onSpot={setSpot} /> : null}
        {latest.length > 0 ? (
          <VideoRow eyebrow="Fresh conversations" title="Latest on the network." videos={latest} onSpot={setSpot} start lead />
        ) : null}
        {haggle ? <EventsRow promo={haggle} onSpot={setSpot} /> : null}
        {haggle ? <HaggleRow promo={haggle} onSpot={setSpot} /> : null}
        {shows.length > 0 ? <ShowsRow eyebrow="Series" title="Shows." shows={shows} onSpot={setSpot} /> : null}
        {shorts.length > 0 ? <TallRow eyebrow="Shorts and clips · More on Transit TV" title="The short version." videos={shorts} onSpot={setSpot} /> : null}
        {channels.length > 0 ? (
          <LiveRow eyebrow="Live TV · Free · No sign-up" title={`Always on. ${count}.`} channels={channels} onSpot={setSpot} start={latest.length === 0} />
        ) : null}
        {channels.length > 0 ? (
          <ChannelRow eyebrow="Influence TV channels" title="Find your channel." channels={channels} onSpot={setSpot} />
        ) : null}
        {onDemand.length > 0 ? (
          <ChannelRow eyebrow="Watch any time" title="On-demand channels." channels={onDemand} onSpot={setSpot} onDemand />
        ) : null}
        {!loading ? <ShowRow eyebrow="Originals" title="Shows on the network." channels={channels} onSpot={setSpot} /> : null}
        {empty ? <p className="mt-[3vw] px-[5vw] text-[1.5vw] text-itv-muted">Nothing has been published yet. Check back soon.</p> : null}
      </Rows>
    </div>
  );
}
