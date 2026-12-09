"use client";
import { useState } from "react";
import Link from "next/link";
import useSWR from "swr";
import { Play } from "lucide-react";
import { swrFetcher } from "@/lib/api";
import { formatDuration } from "@/lib/constants";
import { Skeleton } from "@/components/ui/Spinner";
import { Badge } from "@/components/ui/Badge";
import { DisplayAd, SponsorLogo } from "@/components/ads/DisplayAd";

interface Episode {
  id: string;
  title: string | null;
  description: string | null;
  thumbnail_url: string | null;
  duration_seconds: number | null;
  episode_number: number | null;
  is_premium: boolean;
  is_patron_exclusive: boolean;
}
interface Season { id: string; number: number; title: string | null; episodes: Episode[] }
interface Show {
  id: string;
  title: string;
  slug: string;
  description: string | null;
  genre: string | null;
  poster_url: string | null;
  banner_url: string | null;
  channel_name: string;
  channel_slug: string;
  seasons: Season[];
  episodes: Episode[];
  episodeCount: number;
}

export default function ShowPage({ params }: { params: { slug: string } }) {
  const { data: show, error, isLoading } = useSWR<Show>(`/api/shows/${params.slug}`, swrFetcher, { shouldRetryOnError: false });
  // Tabs: each season, then "More episodes" for any without a season.
  const tabs = show
    ? [
        ...show.seasons.map((s) => ({ key: s.id, label: s.title ? `Season ${s.number}: ${s.title}` : `Season ${s.number}`, episodes: s.episodes })),
        ...(show.episodes.length ? [{ key: "none", label: show.seasons.length ? "More episodes" : "Episodes", episodes: show.episodes }] : []),
      ]
    : [];
  const [tab, setTab] = useState<string | null>(null);
  const current = tabs.find((t) => t.key === tab) ?? tabs[0];
  const first = tabs[0]?.episodes[0];
  const hero = show?.banner_url ?? first?.thumbnail_url ?? null;

  if (isLoading) {
    return (
      <div className="mx-auto max-w-[1400px] px-4 py-10 sm:px-8 lg:px-16">
        <Skeleton className="aspect-[21/9] w-full" />
      </div>
    );
  }
  if (error || !show) {
    return (
      <div className="mx-auto max-w-3xl px-6 py-20 text-center">
        <h1 className="font-display text-[32px] font-bold">This show isn&rsquo;t available.</h1>
        <Link href="/browse" className="mt-4 inline-block text-[14px] text-itv-accent">Browse everything on demand</Link>
      </div>
    );
  }

  return (
    <div className="pb-12">
      <section className="relative">
        <div className="relative aspect-[16/9] max-h-[62vh] w-full overflow-hidden bg-itv-surface2 sm:aspect-[21/9]">
          {hero ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={hero} alt="" className="h-full w-full object-cover" />
          ) : null}
          <span aria-hidden className="absolute inset-0 bg-gradient-to-t from-itv-bg via-itv-bg/60 to-transparent" />
        </div>
        <div className="relative mx-auto -mt-40 flex max-w-[1400px] gap-6 px-4 sm:-mt-52 sm:px-8 lg:px-16">
          {show.poster_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={show.poster_url} alt="" className="hidden aspect-[2/3] w-[180px] shrink-0 object-cover shadow-card md:block" />
          ) : null}
          <div className="self-end">
            <Link href={`/live/${show.channel_slug}`} className="itv-eyebrow hover:text-itv-text">{show.channel_name}</Link>
            <h1 className="mt-2 font-display text-[40px] font-extrabold leading-[0.95] tracking-[-0.02em] sm:text-[60px]">{show.title}</h1>
            <p className="mt-3 text-[13px] text-itv-muted">
              {show.genre ? `${show.genre} · ` : ""}
              {show.seasons.length ? `${show.seasons.length} season${show.seasons.length === 1 ? "" : "s"} · ` : ""}
              {show.episodeCount} episode{show.episodeCount === 1 ? "" : "s"}
            </p>
            {show.description ? <p className="mt-3 max-w-2xl whitespace-pre-line text-[15px] text-itv-text">{show.description}</p> : null}
            <SponsorLogo channel={show.channel_slug} className="mt-3" />
            {first ? (
              <Link href={`/watch/${first.id}`} className="mt-5 inline-flex h-11 items-center gap-2 bg-itv-accent px-5 text-[14px] font-extrabold text-itv-on-accent hover:brightness-110">
                <Play size={16} fill="currentColor" /> Play {tabs[0].key !== "none" ? `S${show.seasons[0]?.number} ` : ""}E{first.episode_number ?? 1}
              </Link>
            ) : null}
          </div>
        </div>
      </section>

      <div className="mx-auto mt-10 max-w-[1400px] px-4 sm:px-8 lg:px-16">
        <DisplayAd placement="leaderboard" channel={show.channel_slug} className="mb-8" />
        {tabs.length > 1 ? (
          <div className="mb-6 flex flex-wrap gap-2" role="tablist">
            {tabs.map((t) => (
              <button
                key={t.key}
                role="tab"
                aria-selected={t.key === current?.key}
                onClick={() => setTab(t.key)}
                className={`border px-4 py-2 text-[13px] font-semibold ${t.key === current?.key ? "border-itv-text bg-itv-text text-black" : "border-itv-border text-itv-muted hover:text-itv-text"}`}
              >
                {t.label}
              </button>
            ))}
          </div>
        ) : null}

        <ol className="divide-y divide-itv-border border-y border-itv-border">
          {(current?.episodes ?? []).map((e, i) => (
            <li key={e.id}>
              <Link href={`/watch/${e.id}`} className="group flex gap-4 py-4 hover:bg-itv-surface">
                <span className="w-8 shrink-0 pt-1 text-right font-mono text-[18px] font-black text-itv-faint">{e.episode_number ?? i + 1}</span>
                <div className="relative aspect-video w-[44%] max-w-[260px] shrink-0 overflow-hidden bg-itv-surface2">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={e.thumbnail_url || "/placeholder.svg"} alt="" loading="lazy" className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" />
                  {e.duration_seconds ? (
                    <span className="absolute bottom-1.5 right-1.5 bg-black/75 px-1.5 py-0.5 text-[11px] font-semibold">{formatDuration(e.duration_seconds)}</span>
                  ) : null}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[15px] font-bold">{e.title ?? `Episode ${e.episode_number ?? i + 1}`}</p>
                  <div className="mt-1 flex gap-1.5">
                    {e.is_premium ? <Badge tone="gold">Premium</Badge> : null}
                    {e.is_patron_exclusive ? <Badge tone="accent">Patrons</Badge> : null}
                  </div>
                  {e.description ? <p className="mt-1 line-clamp-3 text-[13px] text-itv-muted">{e.description}</p> : null}
                </div>
              </Link>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
