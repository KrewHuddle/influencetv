"use client";
import { useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { formatDuration } from "@/lib/constants";

/**
 * A titled horizontal row of tiles. Scrolls by touch or trackpad; on desktop
 * the arrow buttons page it a screen at a time.
 */
export function Shelf({
  title,
  eyebrow,
  href,
  children,
}: {
  title: string;
  eyebrow?: string;
  href?: string;
  children: ReactNode;
}) {
  const row = useRef<HTMLDivElement>(null);
  const page = (dir: 1 | -1) =>
    row.current?.scrollBy({ left: dir * row.current.clientWidth * 0.85, behavior: "smooth" });

  return (
    <section className="group/shelf">
      <div className="mx-auto flex max-w-[1600px] items-end justify-between gap-4 px-4 sm:px-8 lg:px-12">
        <div>
          {eyebrow ? <p className="itv-eyebrow">{eyebrow}</p> : null}
          <h2 className="mt-1 font-display text-[28px] font-bold leading-none text-itv-text sm:text-[32px]">
            {title}
          </h2>
        </div>
        <div className="flex items-center gap-3">
          {href ? (
            <Link href={href} className="text-[13px] font-semibold text-itv-text hover:text-itv-accent">
              See all <span aria-hidden>↗</span>
            </Link>
          ) : null}
          <div className="hidden gap-1 opacity-0 transition-opacity group-hover/shelf:opacity-100 group-focus-within/shelf:opacity-100 lg:flex">
            <button
              onClick={() => page(-1)}
              aria-label={`Scroll ${title} back`}
              className="grid h-8 w-8 place-items-center border border-itv-border text-itv-muted hover:border-itv-muted hover:text-itv-text"
            >
              <ChevronLeft size={16} />
            </button>
            <button
              onClick={() => page(1)}
              aria-label={`Scroll ${title} forward`}
              className="grid h-8 w-8 place-items-center border border-itv-border text-itv-muted hover:border-itv-muted hover:text-itv-text"
            >
              <ChevronRight size={16} />
            </button>
          </div>
        </div>
      </div>
      <div
        ref={row}
        className="mt-4 flex snap-x snap-mandatory gap-3 overflow-x-auto scroll-px-4 px-4 pb-2 [scrollbar-width:none] sm:scroll-px-8 sm:px-8 lg:scroll-px-12 lg:px-[max(3rem,calc((100vw-1600px)/2+3rem))] [&::-webkit-scrollbar]:hidden"
      >
        {children}
      </div>
    </section>
  );
}

export interface TileVideo {
  id: string;
  title: string;
  thumbnail_url?: string | null;
  creator_name?: string | null;
  duration_seconds?: number | null;
  genre?: string | null;
}

/** 16:9 title tile for a shelf. */
export function VideoTile({ video }: { video: TileVideo }) {
  // Artwork that fails to load falls back to the title, not a broken-image icon.
  const [broken, setBroken] = useState(false);
  return (
    <Link
      href={`/watch/${video.id}`}
      className="group w-[72vw] max-w-[320px] shrink-0 snap-start sm:w-[300px]"
    >
      <div className="relative aspect-video overflow-hidden bg-itv-surface2 outline outline-1 -outline-offset-1 outline-transparent transition-[outline-color] group-hover:outline-itv-text group-focus-visible:outline-itv-text">
        {video.thumbnail_url && !broken ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={video.thumbnail_url}
            alt=""
            loading="lazy"
            onError={() => setBroken(true)}
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
          />
        ) : (
          <div className="grid h-full w-full place-items-center px-4 text-center font-display text-xl font-bold leading-tight text-itv-faint">
            {video.title}
          </div>
        )}
        {video.duration_seconds ? (
          <span className="absolute bottom-2 right-2 bg-black/85 px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-white">
            {formatDuration(video.duration_seconds)}
          </span>
        ) : null}
      </div>
      <h3 className="mt-2.5 line-clamp-2 text-[15px] font-semibold leading-snug text-itv-text">
        {video.title}
      </h3>
      <p className="mt-0.5 truncate text-[13px] text-itv-muted">
        {[video.creator_name, video.genre].filter(Boolean).join(" · ")}
      </p>
    </Link>
  );
}

export interface TileChannel {
  id: string;
  name: string;
  slug: string;
  number?: number | null;
  status?: string;
  thumbnail_url?: string | null;
  current_show?: string | null;
}

/** Live channel tile: channel number, what is on now, and whether it is on air. */
export function ChannelTile({ channel }: { channel: TileChannel }) {
  const onAir = Boolean(channel.current_show);
  return (
    <Link
      href={`/live/${channel.slug}`}
      className="group flex w-[78vw] max-w-[360px] shrink-0 snap-start items-stretch border border-itv-border2 bg-itv-surface transition-colors hover:border-itv-muted sm:w-[340px]"
    >
      <div className="grid w-[92px] shrink-0 place-items-center overflow-hidden bg-itv-surface2">
        {channel.thumbnail_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={channel.thumbnail_url} alt="" loading="lazy" className="h-full w-full object-cover" />
        ) : (
          <span className="font-display text-4xl font-bold tabular-nums text-itv-faint transition-colors group-hover:text-itv-text">
            {String(channel.number ?? 0).padStart(2, "0")}
          </span>
        )}
      </div>
      <div className="min-w-0 flex-1 px-4 py-3.5">
        <p className="itv-eyebrow flex items-center gap-1.5">
          {onAir ? (
            <>
              <span className="h-1.5 w-1.5 animate-live-pulse rounded-full bg-itv-live" />
              <span className="text-itv-text">On now</span>
            </>
          ) : (
            "Off air"
          )}
        </p>
        <p className="mt-1.5 truncate text-[15px] font-semibold text-itv-text">
          {channel.current_show ?? "Nothing scheduled"}
        </p>
        <p className="mt-0.5 truncate text-[13px] text-itv-muted">
          CH {channel.number ?? "—"} · {channel.name}
        </p>
      </div>
    </Link>
  );
}
