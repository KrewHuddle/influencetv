"use client";
import Link from "next/link";
import { episodeHref } from "@/lib/types";
import { useLibrary } from "@/store/library";

/** Where you left off, kept in this browser. */
export function ContinueRow() {
  const history = useLibrary((s) => s.history);
  if (!history.length) return null;
  return (
    <section className="mt-10">
      <h2 className="mb-3 px-4 font-display text-xl font-bold sm:px-8 sm:text-2xl">Continue watching</h2>
      <div className="no-scrollbar flex gap-3 overflow-x-auto px-4 sm:gap-4 sm:px-8">
        {history.slice(0, 15).map((h) => (
          <Link key={h.slug} href={episodeHref(h.slug, h.episode ?? 1)} className="group block w-[140px] shrink-0 sm:w-[168px]">
            <div className="relative aspect-[2/3] overflow-hidden rounded-md bg-tt-raised">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {h.image ? <img src={h.image} alt="" className="h-full w-full object-cover" /> : null}
              {h.episodes ? (
                <div className="absolute inset-x-0 bottom-0 h-1 bg-white/25">
                  <div className="h-1 bg-tt-amber" style={{ width: `${Math.min(100, ((h.episode ?? 1) / h.episodes) * 100)}%` }} />
                </div>
              ) : null}
            </div>
            <p className="mt-2 line-clamp-1 text-sm font-semibold group-hover:text-tt-amber">{h.title}</p>
            <p className="text-xs text-tt-muted">Episode {h.episode ?? 1}{h.episodes ? ` of ${h.episodes}` : ""}</p>
          </Link>
        ))}
      </div>
    </section>
  );
}
