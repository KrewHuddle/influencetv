"use client";
import { useMemo } from "react";
import Link from "next/link";
import useSWR from "swr";
import { swrFetcher } from "@/lib/api";
import { Billboard, type BillboardItem } from "@/components/home/Billboard";
import { ChannelTile, Shelf, VideoTile, type TileChannel, type TileVideo } from "@/components/home/Shelf";

interface BrowseVideo extends TileVideo {
  view_count?: number | null;
}
interface HomeChannel extends TileChannel {
  banner_url?: string | null;
  genre?: string | null;
}

const swrOpts = { shouldRetryOnError: false, revalidateOnFocus: false } as const;

/**
 * Home: a featured billboard, then shelves. Everything shown is real catalogue
 * data; a shelf with nothing in it is left out rather than padded.
 */
export default function HomePage() {
  const { data: chData, isLoading: chLoading } = useSWR<{ channels: HomeChannel[] }>(
    "/api/channels",
    swrFetcher,
    { ...swrOpts, refreshInterval: 60_000 }
  );
  const { data: newData, isLoading: newLoading } = useSWR<{ items: BrowseVideo[] }>(
    "/api/browse?sort=new&limit=40",
    swrFetcher,
    swrOpts
  );
  const { data: popData } = useSWR<{ items: BrowseVideo[] }>(
    "/api/browse?sort=trending&limit=20",
    swrFetcher,
    swrOpts
  );

  const channels = chData?.channels ?? [];
  const latest = newData?.items ?? [];
  const popular = popData?.items ?? [];
  const loading = chLoading || newLoading;

  // Up to five featured slots: whatever is on air first, then the newest titles.
  const featured = useMemo<BillboardItem[]>(() => {
    const live: BillboardItem[] = channels
      .filter((c) => c.current_show)
      .slice(0, 2)
      .map((c) => ({
        key: `ch-${c.id}`,
        href: `/live/${c.slug}`,
        title: c.current_show as string,
        eyebrow: `On now · ${c.name}`,
        image: c.banner_url ?? null,
        live: true,
      }));
    const titles: BillboardItem[] = latest
      .filter((v) => v.thumbnail_url)
      .slice(0, 5 - live.length)
      .map((v) => ({
        key: `v-${v.id}`,
        href: `/watch/${v.id}`,
        title: v.title,
        eyebrow: [v.genre, v.creator_name].filter(Boolean).join(" · ") || "New on the network",
        image: v.thumbnail_url,
        durationSeconds: v.duration_seconds,
      }));
    return [...live, ...titles];
  }, [channels, latest]);

  // One shelf per genre that has enough titles to be worth a row.
  const byGenre = useMemo(() => {
    const groups = new Map<string, BrowseVideo[]>();
    for (const v of latest) {
      const g = v.genre?.trim();
      if (!g) continue;
      groups.set(g, [...(groups.get(g) ?? []), v]);
    }
    return [...groups.entries()].filter(([, items]) => items.length >= 3).slice(0, 6);
  }, [latest]);

  const empty = !loading && channels.length === 0 && latest.length === 0;

  return (
    <>
      {featured.length > 0 ? (
        <Billboard items={featured} />
      ) : (
        <section className="relative isolate flex min-h-[62vh] items-end overflow-hidden">
          <div className="absolute inset-0 -z-10 bg-[radial-gradient(120%_90%_at_75%_20%,#3a0b10_0%,#150507_45%,#0b0b0b_80%)]" />
          <div className="mx-auto w-full max-w-[1600px] px-4 pb-14 pt-[calc(var(--topbar-h)+3rem)] sm:px-8 lg:px-12">
            <p className="itv-eyebrow">Influence TV Network</p>
            <h1 className="mt-3 max-w-3xl font-display text-[clamp(2.5rem,6vw,4.75rem)] font-bold leading-[0.95]">
              Stories. Culture. Faith. Life.
            </h1>
            <p className="mt-4 max-w-xl text-[17px] leading-relaxed text-itv-muted">
              {loading
                ? "Loading what's on…"
                : "Free live channels and on-demand shows. New programming is on the way."}
            </p>
            <div className="mt-7 flex flex-wrap gap-3">
              <Link
                href="/live"
                className="bg-itv-accent px-6 py-3 text-[15px] font-semibold text-itv-on-accent hover:bg-itv-accent-strong"
              >
                Live TV
              </Link>
              <Link
                href="/browse"
                className="border border-itv-border px-6 py-3 text-[15px] font-semibold text-itv-text hover:border-itv-muted"
              >
                Browse on demand
              </Link>
            </div>
          </div>
        </section>
      )}

      <div className="space-y-14 py-10">
        {channels.length > 0 ? (
          <Shelf title="Live TV" eyebrow="On the air" href="/live">
            {channels.map((c) => (
              <ChannelTile key={c.id} channel={c} />
            ))}
          </Shelf>
        ) : null}

        {latest.length > 0 ? (
          <Shelf title="Latest on the network" eyebrow="Just added" href="/browse">
            {latest.slice(0, 14).map((v) => (
              <VideoTile key={v.id} video={v} />
            ))}
          </Shelf>
        ) : null}

        {popular.length > 0 ? (
          <Shelf title="Most watched" eyebrow="Popular now" href="/browse?sort=popular">
            {popular.slice(0, 14).map((v) => (
              <VideoTile key={v.id} video={v} />
            ))}
          </Shelf>
        ) : null}

        {byGenre.map(([genre, items]) => (
          <Shelf key={genre} title={genre} href={`/browse?genre=${encodeURIComponent(genre)}`}>
            {items.slice(0, 14).map((v) => (
              <VideoTile key={v.id} video={v} />
            ))}
          </Shelf>
        ))}

        {empty ? (
          <p className="mx-auto max-w-[1600px] px-4 text-[15px] text-itv-muted sm:px-8 lg:px-12">
            Nothing has been published yet. Channels and shows will appear here as they go live.
          </p>
        ) : null}

        <section className="mx-auto max-w-[1600px] px-4 sm:px-8 lg:px-12">
          <div className="grid gap-6 border border-itv-border2 bg-itv-surface p-8 md:grid-cols-[1.5fr_1fr] md:items-center md:p-12">
            <div>
              <p className="itv-eyebrow text-itv-accent">Free to watch</p>
              <h2 className="mt-2 font-display text-[clamp(2rem,4vw,3.25rem)] font-bold leading-[0.95]">
                Watch on the big screen.
              </h2>
              <p className="mt-3 max-w-lg text-[16px] leading-relaxed text-itv-muted">
                Create a free account to keep your place across devices, then link your TV with a
                code. No card needed.
              </p>
            </div>
            <div className="flex flex-wrap gap-3 md:justify-end">
              <Link
                href="/register"
                className="bg-itv-accent px-6 py-3 text-[15px] font-semibold text-itv-on-accent hover:bg-itv-accent-strong"
              >
                Create free account
              </Link>
              <Link
                href="/activate"
                className="border border-itv-border px-6 py-3 text-[15px] font-semibold text-itv-text hover:border-itv-muted"
              >
                Activate a TV
              </Link>
            </div>
          </div>
        </section>
      </div>
    </>
  );
}
