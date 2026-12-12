import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { AppBanner } from "@/components/AppBanner";
import { EpisodeList } from "@/components/EpisodeList";
import { ListButton, ShareButton } from "@/components/ListButton";
import { CategoryTag, Coin, Row, TagChip } from "@/components/ui";
import { get } from "@/lib/server";
import { CATEGORY, episodeHref, type ShowPage } from "@/lib/types";

export const revalidate = 60;

export async function generateMetadata({ params }: { params: { slug: string } }): Promise<Metadata> {
  const d = await get<ShowPage>(`/api/transit/shows/${params.slug}`);
  if (!d) return { title: "Show not found" };
  const desc = d.show.description ?? `${d.show.episode_count} short episodes on Transit TV.`;
  const img = d.show.poster_url ?? d.show.image_url;
  return {
    title: d.show.title,
    description: desc,
    alternates: { canonical: `/drama/${d.show.slug}` },
    openGraph: { title: d.show.title, description: desc, type: "video.tv_show", ...(img ? { images: [{ url: img }] } : {}) },
  };
}

export default async function DramaPage({ params }: { params: { slug: string } }) {
  const d = await get<ShowPage>(`/api/transit/shows/${params.slug}`);
  if (!d) notFound();
  const { show, episodes, recommended, channel, moreFromChannel } = d;
  const img = show.poster_url ?? show.image_url;

  return (
    <>
      <AppBanner />
      <div className="px-4 pt-6 sm:px-8">
        <nav className="text-xs text-tt-muted" aria-label="Breadcrumb">
          <Link href="/" className="hover:text-tt-ink">Home</Link> ›{" "}
          <Link href={`/browse?category=${show.category}`} className="hover:text-tt-ink">{CATEGORY[show.category].name}</Link> ›{" "}
          <span className="text-tt-ink">{show.title}</span>
        </nav>

        <div className="mt-5 grid gap-6 md:grid-cols-[240px_1fr] md:gap-10">
          <div className="mx-auto w-[200px] md:mx-0 md:w-full">
            <div className="aspect-[2/3] overflow-hidden rounded-md bg-tt-raised">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {img ? <img src={img} alt={`${show.title} poster`} className="h-full w-full object-cover" /> : null}
            </div>
          </div>
          <div>
            <CategoryTag category={show.category} />
            <h1 className="mt-3 font-display text-3xl font-extrabold leading-tight sm:text-4xl">{show.title}</h1>
            {channel ? (
              <p className="mt-1 flex items-center gap-2 text-sm text-tt-muted">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {channel.logo_url ? <img src={channel.logo_url} alt="" className="h-5 w-5 rounded-full object-cover" /> : null}
                <span>From <span className="font-semibold text-tt-ink">{channel.name}</span></span>
              </p>
            ) : null}
            <p className="mt-2 text-sm text-tt-muted">
              {show.episode_count} episodes · {show.free_episodes === null ? "all free" : `first ${show.free_episodes} free`}
            </p>
            {show.tags.length ? (
              <div className="mt-4 flex flex-wrap gap-2">
                {show.tags.map((t) => <TagChip key={t} tag={t} />)}
              </div>
            ) : null}
            {show.description ? (
              <>
                <h2 className="mt-6 text-sm font-bold uppercase tracking-wider text-tt-muted">Introduction</h2>
                <p className="mt-2 max-w-2xl leading-relaxed">{show.description}</p>
              </>
            ) : null}
            <div className="mt-6 flex flex-wrap gap-3">
              <Link href={episodeHref(show.slug, 1)} className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-tt-amber px-7 font-bold text-tt-on-amber">
                ▶ Play now
              </Link>
              <ListButton slug={show.slug} title={show.title} image={img} />
              <ShareButton url={`https://gettransittv.com/drama/${show.slug}`} title={show.title} />
            </div>
            {show.free_episodes !== null ? (
              <p className="mt-4 flex items-center gap-2 text-sm text-tt-muted">
                <Coin size={14} /> After episode {show.free_episodes}: {show.coin_price} coins an episode, or everything with the Transit Pass.
              </p>
            ) : null}
          </div>
        </div>

        <section className="mt-10">
          <h2 className="mb-4 font-display text-2xl font-bold">Episodes</h2>
          <EpisodeList slug={show.slug} episodes={episodes} />
        </section>
      </div>
      {channel && (moreFromChannel ?? []).length ? <Row title={`More from ${channel.name}`} shows={moreFromChannel} /> : null}
      <Row title="More like this" shows={recommended} />
    </>
  );
}
