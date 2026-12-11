"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { episodeHref, showHref, type Episode, type ShowPage } from "@/lib/types";
import { useAuth } from "@/store/auth";
import { useLibrary } from "@/store/library";
import { EpisodeList } from "./EpisodeList";
import { Player } from "./Player";
import { Unlock } from "./Unlock";

/** The episode page: the vertical player, then the episode list beside it. */
export function Watch({ initial, index }: { initial: ShowPage; index: number }) {
  const router = useRouter();
  const { token, ready } = useAuth();
  const watched = useLibrary((s) => s.watched);
  const [page, setPage] = useState(initial);
  const { show } = page;
  const ep: Episode | undefined = page.episodes.find((e) => e.episode_index === index);
  const next = page.episodes.find((e) => e.episode_index === index + 1);

  const reload = () => api.get<ShowPage>(`/api/transit/shows/${show.slug}`).then(setPage).catch(() => undefined);
  useEffect(() => {
    if (ready && token) void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, token, show.slug]);

  if (!ep) return null;
  return (
    <div className="grid gap-8 px-4 py-6 sm:px-8 lg:grid-cols-[minmax(0,420px)_1fr]">
      <div>
        <div className="relative mx-auto aspect-[9/16] max-h-[78vh] overflow-hidden rounded-lg bg-black">
          {ep.locked || !ep.hls_url ? (
            <div className="absolute inset-0 grid place-items-center p-4">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {ep.thumbnail_url ? <img src={ep.thumbnail_url} alt="" className="absolute inset-0 h-full w-full object-cover opacity-30 blur-md" /> : null}
              {ready ? <div className="relative w-full"><Unlock videoId={ep.id} episode={index} price={ep.coin_price ?? show.coin_price} onUnlocked={() => void reload()} /></div> : null}
            </div>
          ) : (
            <Player
              src={ep.hls_url}
              poster={ep.thumbnail_url}
              onStart={() => {
                void fetch("/api/transit/views", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ videoId: ep.id }) }).catch(() => undefined);
                watched({ slug: show.slug, title: show.title, image: show.poster_url ?? show.image_url, episode: index, episodes: page.episodes.length });
              }}
              onEnded={() => {
                if (next) router.push(episodeHref(show.slug, next.episode_index));
              }}
            />
          )}
        </div>
        <div className="mx-auto mt-3 flex max-w-[420px] justify-between text-sm font-semibold">
          {index > 1 ? <Link href={episodeHref(show.slug, index - 1)} className="text-tt-muted hover:text-tt-ink">‹ EP.{index - 1}</Link> : <span />}
          {next ? <Link href={episodeHref(show.slug, index + 1)} className="text-tt-amber">EP.{index + 1} ›</Link> : <span className="text-tt-muted">Final episode</span>}
        </div>
      </div>
      <div>
        <Link href={showHref(show.slug)} className="text-sm text-tt-muted hover:text-tt-ink">‹ {show.title}</Link>
        <h1 className="mt-2 font-display text-2xl font-extrabold sm:text-3xl">
          {show.title}: Episode {index}
        </h1>
        {ep.title ? <p className="mt-1 text-tt-muted">{ep.title}</p> : null}
        {ep.description ? <p className="mt-3 max-w-xl text-sm leading-relaxed">{ep.description}</p> : null}
        <h2 className="mb-3 mt-8 text-sm font-bold uppercase tracking-wider text-tt-muted">All episodes</h2>
        <div className="max-h-[60vh] overflow-y-auto pr-1">
          <EpisodeList slug={show.slug} episodes={page.episodes} current={index} compact />
        </div>
      </div>
    </div>
  );
}
