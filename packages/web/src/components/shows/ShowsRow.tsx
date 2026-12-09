"use client";
import Link from "next/link";
import useSWR from "swr";
import { swrFetcher } from "@/lib/api";

export interface ShowSummary {
  id: string;
  title: string;
  slug: string;
  genre: string | null;
  image_url: string | null;
  poster_url: string | null;
  channel_name: string;
  channel_slug: string;
  episode_count: number;
}

/** A row of the network's shows (or one channel's), each a tall poster card. */
export function ShowsRow({ channel, eyebrow = "Shows", title = "Series to binge." }: { channel?: string; eyebrow?: string; title?: string }) {
  const key = `/api/shows${channel ? `?channel=${encodeURIComponent(channel)}` : ""}`;
  const { data } = useSWR<ShowSummary[]>(key, swrFetcher, { shouldRetryOnError: false, revalidateOnFocus: false });
  if (!data?.length) return null;
  return (
    <section className="mt-12">
      <p className="itv-eyebrow">{eyebrow}</p>
      <h2 className="mt-1 font-display text-[28px] font-bold leading-none sm:text-[34px]">{title}</h2>
      <div className="-mx-4 mt-5 flex gap-4 overflow-x-auto px-4 pb-2 [scrollbar-width:none] sm:-mx-8 sm:px-8 lg:-mx-16 lg:px-16 [&::-webkit-scrollbar]:hidden">
        {data.map((s) => (
          <Link key={s.id} href={`/shows/${s.slug}`} className="group w-[40vw] shrink-0 sm:w-[190px]">
            <div className="relative aspect-[2/3] overflow-hidden bg-itv-surface2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={s.image_url || "/placeholder.svg"}
                alt=""
                loading="lazy"
                className={`h-full w-full transition-transform duration-300 group-hover:scale-[1.03] ${s.poster_url ? "object-cover" : "object-cover object-center"}`}
              />
              {!s.poster_url ? (
                <>
                  <span aria-hidden className="absolute inset-x-0 bottom-0 h-2/3 bg-gradient-to-t from-black/95 to-transparent" />
                  <span className="absolute inset-x-3 bottom-3 font-display text-[18px] font-bold leading-tight">{s.title}</span>
                </>
              ) : null}
            </div>
            <p className="mt-2 line-clamp-1 text-[13px] font-semibold">{s.title}</p>
            <p className="text-[12px] text-itv-muted">
              {s.episode_count} episode{s.episode_count === 1 ? "" : "s"} · {s.channel_name}
            </p>
          </Link>
        ))}
      </div>
    </section>
  );
}
