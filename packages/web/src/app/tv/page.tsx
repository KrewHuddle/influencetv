"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import useSWR from "swr";
import { swrFetcher } from "@/lib/api";
import { formatDuration } from "@/lib/constants";
import { exitTVApp, useTVNav } from "@/components/tv/useTVNav";

interface Video {
  id: string;
  title: string;
  description?: string | null;
  thumbnail_url?: string | null;
  creator_name?: string | null;
  duration_seconds?: number | null;
  genre?: string | null;
}
interface Channel {
  id: string;
  name: string;
  slug: string;
  number?: number | null;
  genre?: string | null;
  thumbnail_url?: string | null;
  banner_url?: string | null;
  current_show?: string | null;
}
/** What the top of the screen describes: whatever tile is selected. */
interface Spot {
  eyebrow: string;
  title: string;
  blurb?: string | null;
  image?: string | null;
  meta?: string;
}

const opts = { shouldRetryOnError: false, revalidateOnFocus: false } as const;

function Art({ src, className = "" }: { src?: string | null; className?: string }) {
  const [broken, setBroken] = useState(false);
  if (!src || broken) return <div aria-hidden className={`bg-itv-surface2 ${className}`} />;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" onError={() => setBroken(true)} className={`object-cover ${className}`} />;
}

function Row({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section data-tv-section className="pt-[1.6vw]">
      <h2 className="px-[5vw] font-display text-[2vw] font-bold leading-none">{title}</h2>
      {/* padding leaves room for the focus frame and lift at the row's edges */}
      <div data-tv-row className="flex gap-[1.2vw] overflow-x-auto px-[5vw] py-[1.1vw] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {children}
      </div>
    </section>
  );
}

export default function TVHomePage() {
  const { data: ch, isLoading: l1 } = useSWR<{ channels: Channel[] }>("/api/channels", swrFetcher, { ...opts, refreshInterval: 60_000 });
  const { data: nw, isLoading: l2 } = useSWR<{ items: Video[] }>("/api/browse?sort=new&limit=40&shape=wide", swrFetcher, opts);
  const { data: tr } = useSWR<{ items: Video[] }>("/api/browse?sort=trending&limit=20&shape=wide", swrFetcher, opts);

  const channels = ch?.channels ?? [];
  const latest = nw?.items ?? [];
  const popular = tr?.items ?? [];
  const loading = l1 || l2;

  const genres = useMemo(() => {
    const g = new Map<string, Video[]>();
    for (const v of latest) if (v.genre?.trim()) g.set(v.genre.trim(), [...(g.get(v.genre.trim()) ?? []), v]);
    return [...g.entries()].filter(([, items]) => items.length >= 3).slice(0, 5);
  }, [latest]);

  const [spot, setSpot] = useState<Spot | null>(null);
  useEffect(() => {
    if (!spot && latest[0]) setSpot(videoSpot(latest[0]));
  }, [latest, spot]);

  const exit = useCallback(() => exitTVApp(), []);
  useTVNav({ onBack: exit, ready: !loading });

  const empty = !loading && channels.length === 0 && latest.length === 0;

  return (
    <div className="flex h-full flex-col">
      {/* what's selected: stays put while the rows scroll beneath it */}
      <header className="relative h-[52vh] shrink-0 overflow-hidden">
        <Art key={spot?.image ?? "none"} src={spot?.image} className="absolute inset-0 h-full w-full animate-rise" />
        <div aria-hidden className="absolute inset-0 bg-gradient-to-r from-itv-bg via-itv-bg/75 to-transparent" />
        <div aria-hidden className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-itv-bg to-transparent" />
        <div className="absolute left-[5vw] top-[3vw] leading-none">
          <span className="font-display text-[2vw] font-bold uppercase tracking-[-0.02em]">
            Influence <span className="text-itv-accent">TV</span>
          </span>
          <span className="mt-[0.2vw] block text-[0.6vw] font-semibold uppercase tracking-[0.5em] text-itv-muted">Network</span>
        </div>
        <div className="absolute bottom-[2vw] left-[5vw] max-w-[52vw]">
          <p className="itv-eyebrow text-[1vw]">{spot?.eyebrow ?? "Stories. Culture. Faith. Life."}</p>
          <h1 className="mt-[0.6vw] line-clamp-2 font-display text-[4.6vw] font-extrabold leading-[0.9] tracking-[-0.02em]">
            {spot?.title ?? (loading ? "Loading…" : "Influence TV Network")}
          </h1>
          {spot?.meta ? <p className="mt-[0.9vw] text-[1.25vw] text-itv-muted">{spot.meta}</p> : null}
          {spot?.blurb ? <p className="mt-[0.6vw] line-clamp-2 text-[1.35vw] leading-snug text-white/85">{spot.blurb}</p> : null}
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto pb-[40vh] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {channels.length > 0 ? (
        <Row title="Live TV">
          {channels.map((c, i) => (
            <Link
              key={c.id}
              href={`/tv/live/${c.slug}`}
              data-tv={i === 0 && latest.length === 0 ? "start" : ""}
              onFocus={() =>
                setSpot({
                  eyebrow: c.current_show ? `On now · CH ${c.number ?? ""}` : `CH ${c.number ?? ""} · Off air`,
                  title: c.current_show ?? c.name,
                  meta: c.current_show ? c.name : c.genre ?? undefined,
                  image: c.banner_url ?? c.thumbnail_url,
                })
              }
              className="flex h-[8.5vw] w-[24vw] shrink-0 items-stretch bg-itv-surface"
            >
              <span className="grid w-[7vw] shrink-0 place-items-center overflow-hidden bg-itv-surface2">
                {c.thumbnail_url ? (
                  <Art src={c.thumbnail_url} className="h-full w-full" />
                ) : (
                  <span className="font-display text-[3.2vw] font-extrabold tabular-nums text-itv-faint">{String(c.number ?? 0).padStart(2, "0")}</span>
                )}
              </span>
              <span className="flex min-w-0 flex-1 flex-col justify-center px-[1.2vw]">
                <span className="itv-eyebrow flex items-center gap-[0.4vw] text-[0.8vw]">
                  {c.current_show ? (
                    <>
                      <span className="h-[0.5vw] w-[0.5vw] rounded-full bg-itv-live" />
                      <span className="text-itv-text">On now</span>
                    </>
                  ) : (
                    "Off air"
                  )}
                </span>
                <span className="mt-[0.4vw] truncate text-[1.25vw] font-semibold">{c.current_show ?? "Nothing scheduled"}</span>
                <span className="mt-[0.1vw] truncate text-[1vw] text-itv-muted">{c.name}</span>
              </span>
            </Link>
          ))}
        </Row>
      ) : null}

      {latest.length > 0 ? <VideoRow title="Latest on the network" videos={latest.slice(0, 20)} onSpot={setSpot} start /> : null}
      {popular.length > 0 ? <VideoRow title="Most watched" videos={popular} onSpot={setSpot} /> : null}
      {genres.map(([g, items]) => (
        <VideoRow key={g} title={g} videos={items.slice(0, 20)} onSpot={setSpot} />
      ))}

      {empty ? <p className="mt-[3vw] px-[5vw] text-[1.5vw] text-itv-muted">Nothing has been published yet. Check back soon.</p> : null}
      </div>
    </div>
  );
}

const videoSpot = (v: Video): Spot => ({
  eyebrow: [v.creator_name, v.genre].filter(Boolean).join(" · ") || "On demand",
  title: v.title,
  blurb: v.description,
  image: v.thumbnail_url,
  meta: v.duration_seconds ? formatDuration(v.duration_seconds) : undefined,
});

function VideoRow({ title, videos, onSpot, start }: { title: string; videos: Video[]; onSpot: (s: Spot) => void; start?: boolean }) {
  return (
    <Row title={title}>
      {videos.map((v, i) => (
        <Link
          key={v.id}
          href={`/tv/watch/${v.id}`}
          data-tv={start && i === 0 ? "start" : ""}
          onFocus={() => onSpot(videoSpot(v))}
          className="relative block aspect-video w-[21vw] shrink-0 overflow-hidden bg-itv-surface2"
        >
          <Art src={v.thumbnail_url} className="h-full w-full" />
          <span aria-hidden className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/85 to-transparent" />
          <span className="absolute inset-x-[0.8vw] bottom-[0.6vw] line-clamp-2 text-[1.05vw] font-semibold leading-tight">{v.title}</span>
          {v.duration_seconds ? (
            <span className="absolute right-[0.6vw] top-[0.6vw] bg-black/80 px-[0.4vw] py-[0.1vw] font-mono text-[0.85vw] tabular-nums">
              {formatDuration(v.duration_seconds)}
            </span>
          ) : null}
        </Link>
      ))}
    </Row>
  );
}
