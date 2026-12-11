"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { episodeHref, minutes, type Episode, type ShowPage } from "@/lib/types";
import { useAuth } from "@/store/auth";

/**
 * Numbered episode cards ("EP.n") with a thumbnail, the first 12 then
 * "View more". Locks are checked again for the signed-in viewer.
 */
export function EpisodeList({ slug, episodes: initial, current, compact }: { slug: string; episodes: Episode[]; current?: number; compact?: boolean }) {
  const { token, ready } = useAuth();
  const [episodes, setEpisodes] = useState(initial);
  const [all, setAll] = useState(compact || initial.length <= 12);

  useEffect(() => {
    if (!ready || !token) return;
    api.get<ShowPage>(`/api/transit/shows/${slug}`).then((d) => setEpisodes(d.episodes)).catch(() => undefined);
  }, [ready, token, slug]);

  // Beside the player: bring the episode playing into view.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (compact) box.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
  }, [compact, current]);

  const shown = all ? episodes : episodes.slice(0, 12);
  return (
    <div ref={box}>
      <ul className={compact ? "space-y-2" : "grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6"}>
        {shown.map((e) => {
          const here = current === e.episode_index;
          return (
            <li key={e.id}>
              <Link
                href={episodeHref(slug, e.episode_index)}
                aria-current={here ? "true" : undefined}
                className={`group flex overflow-hidden rounded-md border bg-tt-raised ${here ? "border-tt-amber" : "border-tt-line hover:border-tt-muted"} ${
                  compact ? "items-center gap-3 p-2" : "flex-col"
                }`}
              >
                <div className={`relative shrink-0 overflow-hidden bg-tt-bg ${compact ? "h-16 w-12 rounded-sm" : "aspect-[3/4] w-full"}`}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {e.thumbnail_url ? <img src={e.thumbnail_url} alt="" loading="lazy" className={`h-full w-full object-cover ${e.locked ? "opacity-50" : ""}`} /> : null}
                  {e.locked ? (
                    <span className="absolute right-1.5 top-1.5 grid h-6 w-6 place-items-center rounded-full bg-[rgba(11,16,32,0.8)]" aria-hidden>
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a5 5 0 0 0-5 5v3H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2h-1V7a5 5 0 0 0-5-5Zm-3 8V7a3 3 0 0 1 6 0v3H9Z" /></svg>
                    </span>
                  ) : null}
                </div>
                <div className={compact ? "min-w-0" : "p-2"}>
                  <p className={`text-sm font-bold ${here ? "text-tt-amber" : ""}`}>EP.{e.episode_index}</p>
                  <p className="truncate text-xs text-tt-muted">
                    {e.locked ? `${e.coin_price} coins` : [e.title, minutes(e.duration_seconds)].filter(Boolean).join(" · ")}
                  </p>
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
      {!all ? (
        <button onClick={() => setAll(true)} className="mt-4 w-full rounded-full border border-tt-line py-3 text-sm font-semibold hover:border-tt-muted">
          View more ({episodes.length - 12} episodes)
        </button>
      ) : null}
    </div>
  );
}
