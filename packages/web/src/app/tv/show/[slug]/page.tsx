"use client";
import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import useSWR from "swr";
import { swrFetcher } from "@/lib/api";
import { formatDuration } from "@/lib/constants";
import { resumeAt } from "@/lib/tvLibrary";
import { Art, Row, Rows, Spotlight, cleanTitle, tvSwr, type Spot } from "@/components/tv/TVParts";
import { useTVNav } from "@/components/tv/useTVNav";

interface Episode {
  id: string;
  title: string;
  description?: string | null;
  thumbnail_url?: string | null;
  duration_seconds?: number | null;
  episode_number?: number | null;
}
interface ShowDetail {
  title: string;
  description?: string | null;
  banner_url?: string | null;
  poster_url?: string | null;
  channel_name?: string | null;
  seasons: { id: string; number: number; title: string | null; episodes: Episode[] }[];
  episodes: Episode[];
}

/** A show: pick a season, then an episode. Episodes play on into the next. */
export default function TVShowPage() {
  const { slug } = useParams<{ slug: string }>();
  const router = useRouter();
  const back = useCallback(() => router.back(), [router]);
  const { data: show, isLoading } = useSWR<ShowDetail>(`/api/shows/${encodeURIComponent(slug)}`, swrFetcher, tvSwr);
  useTVNav({ onBack: back, ready: !isLoading });
  const [pick, setPick] = useState<string | null>(null);

  const groups = useMemo(() => {
    if (!show) return [];
    const g = show.seasons.map((s) => ({
      key: s.id,
      label: s.title ? `Season ${s.number}: ${s.title}` : `Season ${s.number}`,
      season: s.number as number | null,
      episodes: s.episodes,
    }));
    if (show.episodes.length) g.push({ key: "loose", label: g.length ? "More" : "Episodes", season: null, episodes: show.episodes });
    return g.filter((x) => x.episodes.length);
  }, [show]);
  const group = groups.find((g) => g.key === pick) ?? groups[0];

  const showSpot: Spot | null = show
    ? {
        eyebrow: show.channel_name ?? "Show",
        title: show.title,
        blurb: show.description,
        image: show.banner_url,
        poster: show.banner_url ? null : show.poster_url,
      }
    : null;
  const [spot, setSpot] = useState<Spot | null>(null);

  const href = (i: number) => {
    const ids = group!.episodes.map((e) => e.id);
    const rest = ids.slice(i + 1).join(",");
    return `/tv/watch/${ids[i]}${rest ? `?next=${rest}` : ""}`;
  };

  return (
    <div className="flex h-full flex-col">
      <Spotlight spot={spot ?? showSpot} fallbackTitle={isLoading ? "Loading…" : "Show not found"} />
      <Rows>
        {groups.length > 1 ? (
          <Row title="Seasons">
            {groups.map((g, i) => (
              <button
                key={g.key}
                type="button"
                data-tv={i === 0 ? "start" : ""}
                onClick={() => setPick(g.key)}
                onFocus={() => setSpot(showSpot)}
                className={`tv-flat shrink-0 border-[0.15vw] px-[1.4vw] py-[0.7vw] text-[1.3vw] font-semibold ${
                  g.key === group?.key ? "border-itv-accent text-itv-text" : "border-transparent bg-itv-surface2 text-itv-muted"
                } focus:bg-white focus:text-black`}
              >
                {g.label}
              </button>
            ))}
          </Row>
        ) : null}
        {group ? (
          <Row key={group.key} title={group.label}>
            {group.episodes.map((e, i) => {
              const at = resumeAt(e.id);
              return (
                <Link
                  key={e.id}
                  href={href(i)}
                  data-tv={groups.length <= 1 && i === 0 ? "start" : ""}
                  onFocus={() =>
                    setSpot({
                      eyebrow: [show?.title, group.season ? `S${group.season}` : null, `E${e.episode_number ?? i + 1}`].filter(Boolean).join(" · "),
                      title: cleanTitle(e.title),
                      blurb: e.description,
                      image: e.thumbnail_url ?? show?.banner_url,
                      meta: e.duration_seconds ? formatDuration(e.duration_seconds) : undefined,
                    })
                  }
                  className="relative block aspect-video w-[21vw] shrink-0 overflow-hidden bg-itv-surface2"
                >
                  <Art src={e.thumbnail_url ?? show?.banner_url} className="h-full w-full" />
                  <span aria-hidden className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/85 to-transparent" />
                  <span className="absolute left-[0.8vw] top-[0.6vw] bg-black/80 px-[0.4vw] text-[0.9vw] font-bold">E{e.episode_number ?? i + 1}</span>
                  <span className="absolute inset-x-[0.8vw] bottom-[0.9vw] line-clamp-2 text-[1.05vw] font-semibold leading-tight">{cleanTitle(e.title)}</span>
                  {at > 0 && e.duration_seconds ? (
                    <span className="absolute inset-x-0 bottom-0 h-[0.3vw] bg-white/25">
                      <span className="block h-full bg-itv-accent" style={{ width: `${Math.min(100, (at / e.duration_seconds) * 100)}%` }} />
                    </span>
                  ) : null}
                </Link>
              );
            })}
          </Row>
        ) : !isLoading ? (
          <p className="mt-[3vw] px-[5vw] text-[1.5vw] text-itv-muted">No episodes yet. Press Back to return.</p>
        ) : null}
      </Rows>
    </div>
  );
}
