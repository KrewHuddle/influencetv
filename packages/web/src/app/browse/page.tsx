"use client";
import { Fragment, Suspense } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Search } from "lucide-react";
import useSWR from "swr";
import { swrFetcher } from "@/lib/api";
import { VideoCard, type VideoSummary } from "@/components/video/VideoCard";
import { Button } from "@/components/ui/Button";
import { Skeleton } from "@/components/ui/Spinner";
import { ShowsRow } from "@/components/shows/ShowsRow";
import { DisplayAd } from "@/components/ads/DisplayAd";

interface Channel { id: string; name: string; slug: string; number?: number | null; genre?: string | null }
interface ByChannel { channels: { channel: Channel; items: VideoSummary[] }[]; unassigned: VideoSummary[] }
const swr = { shouldRetryOnError: false, revalidateOnFocus: false } as const;
const no = (n?: number | null) => String(n ?? 0).padStart(2, "0");

function Row({ eyebrow, title, href, items }: { eyebrow?: string; title: string; href?: string; items: VideoSummary[] }) {
  return (
    <section className="mt-12">
      <div className="flex items-end justify-between gap-4">
        <div>
          {eyebrow ? <p className="itv-eyebrow">{eyebrow}</p> : null}
          <h2 className="mt-1 font-display text-[28px] font-bold leading-none sm:text-[34px]">{title}</h2>
        </div>
        {href ? (
          <Link href={href} className="shrink-0 text-[13px] font-semibold text-itv-muted hover:text-itv-text">
            See all
          </Link>
        ) : null}
      </div>
      <div className="-mx-4 mt-5 flex gap-4 overflow-x-auto px-4 pb-2 [scrollbar-width:none] sm:-mx-8 sm:px-8 lg:-mx-16 lg:px-16 [&::-webkit-scrollbar]:hidden">
        {items.map((v) => (
          <div key={v.id} className="w-[68vw] shrink-0 sm:w-[300px]">
            <VideoCard video={v} />
          </div>
        ))}
      </div>
    </section>
  );
}

function OnDemand() {
  const router = useRouter();
  const slug = useSearchParams().get("channel") ?? "";
  const { data: chData } = useSWR<{ channels: Channel[] }>("/api/channels", swrFetcher, swr);
  const channels = chData?.channels ?? [];
  const active = channels.find((c) => c.slug === slug);

  const all = useSWR<ByChannel>(slug ? null : "/api/browse/by-channel?shape=wide&limit=12", swrFetcher, swr);
  const shorts = useSWR<{ items: VideoSummary[] }>(slug ? null : "/api/browse?sort=new&limit=12&shape=tall", swrFetcher, swr);
  const one = useSWR<{ items: VideoSummary[] }>(slug ? `/api/browse?sort=new&limit=60&channel=${encodeURIComponent(slug)}` : null, swrFetcher, swr);
  const loading = slug ? one.isLoading : all.isLoading;
  const failed = slug ? one.error : all.error;
  const groups = all.data?.channels ?? [];
  const other = all.data?.unassigned ?? [];
  const empty = slug ? (one.data?.items.length ?? 0) === 0 : groups.length === 0 && other.length === 0;

  const chip = (on: boolean) =>
    `shrink-0 border px-4 py-2 text-[13px] font-semibold transition-colors ${on ? "border-itv-text bg-itv-text text-black" : "border-itv-border text-itv-muted hover:border-itv-muted hover:text-itv-text"}`;

  return (
    <div className="mx-auto max-w-[1600px] px-4 pb-8 pt-10 sm:px-8 lg:px-16">
      <div className="flex flex-wrap items-end justify-between gap-6">
        <div>
          <p className="itv-eyebrow">On Demand</p>
          <h1 className="mt-2 font-display text-[44px] font-extrabold leading-[0.9] tracking-[-0.02em] sm:text-[64px]">
            {active ? active.name : "Watch when you want."}
          </h1>
          <p className="mt-3 max-w-xl text-[15px] text-itv-muted">
            {active ? `Everything on demand from channel ${no(active.number)}${active.genre ? `, ${active.genre}` : ""}.` : "Every show on the network, free, organised by channel."}
          </p>
        </div>
        <Link href="/search" className="flex h-11 items-center gap-2 border border-itv-border px-4 text-[14px] text-itv-muted hover:border-itv-muted hover:text-itv-text">
          <Search size={16} /> Search shows, channels, people
        </Link>
      </div>

      <nav aria-label="Channels" className="-mx-4 mt-8 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0 [&::-webkit-scrollbar]:hidden">
        <button type="button" onClick={() => router.push("/browse")} aria-pressed={!slug} className={chip(!slug)}>All channels</button>
        {channels.map((c) => (
          <button key={c.id} type="button" onClick={() => router.push(`/browse?channel=${c.slug}`)} aria-pressed={c.slug === slug} className={chip(c.slug === slug)}>
            {c.name}
          </button>
        ))}
      </nav>

      <DisplayAd placement="leaderboard" channel={slug || null} className="mt-8" />

      {loading ? (
        <div className="mt-12 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="aspect-video" />)}
        </div>
      ) : failed ? (
        <div className="mt-12 border border-itv-border p-10 text-center">
          <p className="text-[15px] text-itv-muted">The library isn&rsquo;t loading right now.</p>
          <Button variant="ghost" className="mt-4" onClick={() => (slug ? one.mutate() : all.mutate())}>Try again</Button>
        </div>
      ) : empty ? (
        <p className="mt-12 border border-itv-border p-10 text-center text-[15px] text-itv-muted">
          {active ? `${active.name} has nothing on demand yet. Check back soon.` : "Nothing has been published yet. Check back soon."}
        </p>
      ) : slug ? (
        <>
        <ShowsRow channel={slug} eyebrow="Shows" title={`Shows on ${active?.name ?? "this channel"}.`} />
        <div className="mt-10 grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 lg:grid-cols-4">
          {one.data!.items.map((v) => <VideoCard key={v.id} video={v} />)}
        </div>
        </>
      ) : (
        <>
          <ShowsRow />
          {groups.map((g, gi) => (
            <Fragment key={g.channel.id}>
            {gi === 2 ? <DisplayAd placement="rectangle" className="mt-12" /> : null}
            <Row eyebrow={`CH ${no(g.channel.number)}${g.channel.genre ? ` · ${g.channel.genre}` : ""}`} title={`${g.channel.name}.`} href={`/browse?channel=${g.channel.slug}`} items={g.items} />
            </Fragment>
          ))}
          {other.length > 0 ? <Row eyebrow="Across the network" title="More to watch." items={other} /> : null}
          {(shorts.data?.items.length ?? 0) > 0 ? (
            <section className="mt-12">
              <p className="itv-eyebrow">Shorts and clips</p>
              <h2 className="mt-1 font-display text-[28px] font-bold leading-none sm:text-[34px]">The short version.</h2>
              <div className="-mx-4 mt-5 flex gap-3 overflow-x-auto px-4 pb-2 [scrollbar-width:none] sm:-mx-8 sm:px-8 lg:-mx-16 lg:px-16 [&::-webkit-scrollbar]:hidden">
                {shorts.data!.items.map((v) => (
                  <Link key={v.id} href={`/watch/${v.id}`} className="group relative aspect-[9/16] w-[42vw] shrink-0 overflow-hidden bg-itv-surface2 sm:w-[200px]">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={v.thumbnail_url || "/placeholder.svg"} alt="" loading="lazy" className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" />
                    <span aria-hidden className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/90 to-transparent" />
                    <span className="absolute inset-x-3 bottom-3 line-clamp-3 text-[13px] font-semibold leading-tight">{v.title.replace(/(\s+#[\w-]+)+\s*$/u, "")}</span>
                  </Link>
                ))}
              </div>
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}

export default function BrowsePage() {
  return (
    <Suspense fallback={<div className="px-6 py-10 text-sm text-itv-faint">Loading…</div>}>
      <OnDemand />
    </Suspense>
  );
}
