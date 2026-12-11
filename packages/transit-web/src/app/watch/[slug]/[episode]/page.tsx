import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { Row } from "@/components/ui";
import { Watch } from "@/components/Watch";
import { get } from "@/lib/server";
import type { ShowPage } from "@/lib/types";

export const revalidate = 60;

type Params = { slug: string; episode: string };
const indexOf = (p: Params) => Number(/^episode-(\d{1,4})$/.exec(p.episode)?.[1] ?? NaN);

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const d = await get<ShowPage>(`/api/transit/shows/${params.slug}`);
  const n = indexOf(params);
  if (!d || !n) return { title: "Episode not found" };
  const ep = d.episodes.find((e) => e.episode_index === n);
  const title = `${d.show.title} Episode ${n}`;
  return {
    title,
    description: ep?.description ?? d.show.description ?? `Watch ${title} on Transit TV.`,
    alternates: { canonical: `/watch/${d.show.slug}/episode-${n}` },
    openGraph: { title, type: "video.episode", ...(ep?.thumbnail_url ? { images: [{ url: ep.thumbnail_url }] } : {}) },
  };
}

export default async function WatchPage({ params }: { params: Params }) {
  const d = await get<ShowPage>(`/api/transit/shows/${params.slug}`);
  const n = indexOf(params);
  if (!d || !n || !d.episodes.some((e) => e.episode_index === n)) notFound();
  return (
    <>
      <Watch initial={d} index={n} />
      <Row title="More like this" shows={d.recommended} />
    </>
  );
}
