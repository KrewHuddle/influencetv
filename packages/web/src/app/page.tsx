"use client";
import { useState } from "react";
import Link from "next/link";
import useSWR from "swr";
import { swrFetcher } from "@/lib/api";
import { formatDuration } from "@/lib/constants";
import { SHOWS, showHref } from "@/lib/shows";
import { VideoPlayer } from "@/components/video/VideoPlayer";
import { YouTubePlayer } from "@/components/video/YouTubePlayer";
import { useTuneIn } from "@/hooks/useTuneIn";

interface HomeVideo {
  id: string;
  title: string;
  description?: string | null;
  thumbnail_url?: string | null;
  creator_name?: string | null;
  duration_seconds?: number | null;
  genre?: string | null;
}
interface HomeChannel {
  id: string;
  name: string;
  slug: string;
  number?: number | null;
  genre?: string | null;
  thumbnail_url?: string | null;
  banner_url?: string | null;
  current_show?: string | null;
  is_main?: boolean;
  mode?: "live" | "on_demand";
  hls_output_url?: string | null;
}

const swrOpts = { shouldRetryOnError: false, revalidateOnFocus: false } as const;
const WRAP = "mx-auto w-full max-w-[1600px] px-4 sm:px-8 lg:px-16";

/** Artwork that degrades to a tinted panel, never a broken-image icon. */
function Art({ src, className = "" }: { src?: string | null; className?: string }) {
  const [broken, setBroken] = useState(false);
  if (!src || broken) return <div aria-hidden className={`bg-itv-surface2 ${className}`} />;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="" loading="lazy" onError={() => setBroken(true)} className={`object-cover ${className}`} />
  );
}

/** Section opener: small label, big condensed headline, optional link. */
function SectionHead({
  eyebrow,
  title,
  href,
  linkLabel,
}: {
  eyebrow: string;
  title: string;
  href?: string;
  linkLabel?: string;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 border-b border-itv-border pb-5">
      <div>
        <p className="itv-eyebrow">{eyebrow}</p>
        <h2 className="mt-1.5 font-display text-[clamp(2.5rem,5vw,4rem)] font-bold leading-[0.95]">{title}</h2>
      </div>
      {href ? (
        <Link href={href} className="text-[15px] font-semibold text-itv-text hover:text-itv-accent">
          {linkLabel} <span aria-hidden>↗</span>
        </Link>
      ) : null}
    </div>
  );
}

/** A square channel tile: its cover art, or its name over a plain tile. */
function ChannelTile({ c, href }: { c: HomeChannel; href: string }) {
  return (
    <Link
      href={href}
      className="group relative flex aspect-square flex-col justify-end overflow-hidden bg-itv-surface2 p-4"
    >
      {c.thumbnail_url ? null : <Art src={c.banner_url} className="absolute inset-0 h-full w-full transition-transform duration-500 group-hover:scale-[1.05]" />}
      {c.thumbnail_url ? (
        // Cover art carries the channel's own title, so only tag the number.
        // The name sits underneath and shows if the cover fails to load.
        <>
          <span className="relative font-display text-[28px] font-bold leading-[0.95]">{c.name}</span>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={c.thumbnail_url}
            alt=""
            loading="lazy"
            onError={(e) => { e.currentTarget.style.display = "none"; }}
            className="absolute inset-0 h-full w-full bg-itv-bg object-cover transition-transform duration-500 group-hover:scale-[1.05]"
          />
          <span className="absolute left-0 top-0 bg-black/80 px-2 py-1 text-[11px] font-bold tracking-wide">CH {c.number ?? "—"}</span>
        </>
      ) : (
        <>
          <div aria-hidden className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/30 to-transparent" />
          <span className="relative font-display text-[28px] font-bold leading-[0.95]">{c.name}</span>
          <span className="relative mt-1.5 text-[12px] text-white/70">
            CH {c.number ?? "—"}
            {c.genre ? ` · ${c.genre}` : ""}
          </span>
        </>
      )}
    </Link>
  );
}

/** Drop trailing hashtags ("… #shorts") from a title for display. */
const cleanTitle = (t: string) => t.replace(/(\s+#[\w-]+)+\s*$/u, "").trim() || t;

const showLine = (v: HomeVideo) => [v.creator_name, v.genre].filter(Boolean).join(" · ");

/**
 * Home, editorial layout: a headliner beside three more picks, the latest
 * episodes with their descriptions, the live channels, then the channel grid.
 * Only real catalogue data is shown; an empty section is left out.
 */
export default function HomePage() {
  const { data: chData, isLoading: chLoading } = useSWR<{ channels: HomeChannel[] }>(
    "/api/channels",
    swrFetcher,
    { ...swrOpts, refreshInterval: 60_000 }
  );
  // Widescreen titles carry the page; portrait ones (Shorts, phone-shot
  // episodes) get their own row of tall tiles further down.
  const { data: newData, isLoading: newLoading } = useSWR<{ items: HomeVideo[] }>(
    "/api/browse?sort=new&limit=24&shape=wide",
    swrFetcher,
    swrOpts
  );
  const { data: tallData } = useSWR<{ items: HomeVideo[] }>(
    "/api/browse?sort=new&limit=12&shape=tall",
    swrFetcher,
    swrOpts
  );

  const all = chData?.channels ?? [];
  // The main channel plays at the top; the rest are one step away.
  const main = all.find((c) => c.is_main);
  const { currentItem: nowOnMain, elapsedSeconds: mainElapsed } = useTuneIn(main?.id ?? null);
  const channels = all.filter((c) => c.mode !== "on_demand");
  const onDemandChannels = all.filter((c) => c.mode === "on_demand");
  const latest = newData?.items ?? [];
  const shorts = tallData?.items ?? [];
  const loading = chLoading || newLoading;
  const onAir = channels.filter((c) => c.current_show);
  const liveNow = onAir[0];

  // With the main channel on top, its title is the page's heading.
  const LeadTitle = main ? "h2" : "h1";
  const [lead, ...rest] = latest;
  const side = rest.slice(0, 3);
  const episodes = rest.slice(3, 9).length >= 3 ? rest.slice(3, 9) : rest.slice(0, 6);

  return (
    <div className="pt-[var(--topbar-h)]">
      {/* network strip */}
      <div className="border-b border-itv-border2">
        <div className={`${WRAP} flex flex-wrap items-center justify-between gap-x-6 gap-y-1 py-2.5 text-[12px] text-itv-muted`}>
          <span>Stories. Culture. Faith. Life.</span>
          {liveNow ? (
            <Link href={`/live/${liveNow.slug}`} className="hover:text-itv-text">
              <span className="mr-1.5 inline-block h-1.5 w-1.5 animate-live-pulse rounded-full bg-itv-live align-middle" />
              Live now: {liveNow.current_show} on {liveNow.name}{" "}
              <span className="ml-1 font-semibold text-itv-text">Watch ↗</span>
            </Link>
          ) : (
            <Link href="/live" className="hover:text-itv-text">
              Live TV guide <span aria-hidden>↗</span>
            </Link>
          )}
        </div>
      </div>

      {/* the main channel, playing */}
      {main ? (
        <section className={`${WRAP} pt-6`}>
          <div className="flex flex-wrap gap-4">
            <div className="relative min-w-0 flex-[2_1_560px] bg-black">
              {nowOnMain?.youtubeVideoId ? (
                // This slot is a YouTube title: it plays from YouTube, joined at
                // the point the channel has reached (the same as the channel page).
                <YouTubePlayer
                  youtubeVideoId={nowOnMain.youtubeVideoId}
                  title={nowOnMain.title}
                  startOffset={mainElapsed}
                  autoPlay
                  linear
                />
              ) : main.hls_output_url ? (
                <VideoPlayer hlsUrl={main.hls_output_url} posterUrl={main.banner_url ?? undefined} />
              ) : (
                <div className="flex aspect-video items-center justify-center text-itv-muted">The channel is starting up.</div>
              )}
            </div>
            <div className="flex min-w-0 flex-[1_1_300px] flex-col justify-between gap-6 bg-itv-surface p-6">
              <div>
                <p className="itv-eyebrow">
                  <span className="mr-1.5 inline-block h-1.5 w-1.5 animate-live-pulse rounded-full bg-itv-live align-middle" />
                  On now · Channel {main.number ?? 1}
                </p>
                <h1 className="mt-2.5 font-display text-[clamp(2rem,3.4vw,3.25rem)] font-extrabold leading-[0.92] tracking-[-0.01em]">
                  {nowOnMain?.title ?? main.current_show ?? main.name}
                </h1>
                <p className="mt-3 text-[15px] leading-relaxed text-itv-muted">
                  {main.current_show ? `Playing live on ${main.name}.` : "Free, live, and always on."} It starts muted; tap the video for sound.
                </p>
              </div>
              <div className="flex flex-col gap-2.5">
                <Link href={`/live/${main.slug}`} className="bg-itv-accent px-5 py-3.5 text-center text-[16px] font-bold text-itv-on-accent hover:bg-itv-accent-strong">
                  <span aria-hidden>▸</span> Watch full screen
                </Link>
                <div className="grid grid-cols-2 gap-2.5">
                  <Link href="/live" className="border border-itv-border px-4 py-3 text-center text-[14px] font-bold hover:border-itv-cyan hover:text-itv-cyan">
                    More channels
                  </Link>
                  <Link href="/browse" className="border border-itv-border px-4 py-3 text-center text-[14px] font-bold hover:border-itv-cyan hover:text-itv-cyan">
                    On Demand
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </section>
      ) : null}

      {/* headliner */}
      <section className={`${WRAP} pt-6`}>
        {lead ? (
          <div className="flex flex-wrap gap-4">
            <Link
              href={`/watch/${lead.id}`}
              className="group relative flex min-h-[420px] min-w-0 flex-[2_1_560px] flex-col justify-end overflow-hidden bg-itv-surface2 p-6 sm:min-h-[520px] sm:p-9"
            >
              <Art src={lead.thumbnail_url} className="absolute inset-0 h-full w-full transition-transform duration-500 group-hover:scale-[1.03]" />
              <div aria-hidden className="absolute inset-0 bg-gradient-to-t from-black via-black/55 to-transparent" />
              <div className="relative">
                <p className="itv-eyebrow text-white/80">The headliner{showLine(lead) ? ` · ${showLine(lead)}` : ""}</p>
                <LeadTitle className="mt-2.5 max-w-3xl font-display text-[clamp(2.75rem,7vw,6.25rem)] font-extrabold leading-[0.88] tracking-[-0.02em]">
                  {lead.title}
                </LeadTitle>
                {lead.description ? (
                  <p className="mt-4 line-clamp-2 max-w-xl text-[17px] leading-relaxed text-white/85">{lead.description}</p>
                ) : null}
                <span className="mt-6 inline-flex items-center gap-2 bg-itv-accent px-6 py-3.5 text-[16px] font-bold text-itv-on-accent transition-colors group-hover:bg-itv-accent-strong">
                  <span aria-hidden>▸</span> Watch now
                  {lead.duration_seconds ? (
                    <span className="font-mono text-[13px] font-normal opacity-80">{formatDuration(lead.duration_seconds)}</span>
                  ) : null}
                </span>
              </div>
            </Link>
            {side.length > 0 ? (
              <div className="flex min-w-0 flex-[1_1_300px] flex-col gap-4">
                {side.map((v) => (
                  <Link
                    key={v.id}
                    href={`/watch/${v.id}`}
                    className="group relative flex min-h-[160px] flex-1 flex-col justify-end overflow-hidden bg-itv-surface2 p-5"
                  >
                    <Art src={v.thumbnail_url} className="absolute inset-0 h-full w-full transition-transform duration-500 group-hover:scale-[1.04]" />
                    <div aria-hidden className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/40 to-transparent" />
                    <p className="itv-eyebrow relative text-white/75">{showLine(v) || "New"}</p>
                    <h2 className="relative mt-1.5 font-display text-[30px] font-bold leading-[0.95]">{v.title}</h2>
                  </Link>
                ))}
              </div>
            ) : null}
          </div>
        ) : (
          <div className="bg-itv-surface px-6 py-20 sm:px-12">
            <p className="itv-eyebrow">Influence TV Network</p>
            <h1 className="mt-2.5 max-w-3xl font-display text-[clamp(2.75rem,7vw,6.25rem)] font-extrabold leading-[0.88] tracking-[-0.02em]">
              Stories. Culture. Faith. Life.
            </h1>
            <p className="mt-5 max-w-xl text-[17px] leading-relaxed text-itv-muted">
              {loading ? "Loading what's on…" : "Free live channels and on-demand shows. New programming is on the way."}
            </p>
            <Link href="/live" className="mt-7 inline-block bg-itv-accent px-6 py-3.5 text-[16px] font-bold text-itv-on-accent hover:bg-itv-accent-strong">
              Live TV ↗
            </Link>
          </div>
        )}
      </section>

      {/* latest episodes */}
      {episodes.length > 0 ? (
        <section className={`${WRAP} pt-16 sm:pt-20`}>
          <SectionHead eyebrow="Fresh conversations" title="Latest on the network." href="/browse" linkLabel="Full episode library" />
          <div className="mt-7 grid gap-x-5 gap-y-9 sm:grid-cols-2 lg:grid-cols-3">
            {episodes.map((v) => (
              <Link key={v.id} href={`/watch/${v.id}`} className="group block">
                <div className="relative aspect-video overflow-hidden bg-itv-surface2">
                  <Art src={v.thumbnail_url} className="h-full w-full transition-transform duration-300 group-hover:scale-[1.04]" />
                  {v.duration_seconds ? (
                    <span className="absolute bottom-2.5 right-2.5 bg-itv-bg px-1.5 py-0.5 font-mono text-[12px] tabular-nums">
                      {formatDuration(v.duration_seconds)}
                    </span>
                  ) : null}
                </div>
                {showLine(v) ? <p className="itv-eyebrow mt-3.5">{showLine(v)}</p> : null}
                <h3 className="mt-1.5 text-[21px] font-bold leading-tight group-hover:text-itv-accent">{v.title}</h3>
                {v.description ? (
                  <p className="mt-1.5 line-clamp-2 text-[14px] leading-relaxed text-itv-muted">{v.description}</p>
                ) : null}
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      {/* portrait videos: tall tiles, cropped to the frame inside YouTube's blurred plate */}
      {shorts.length > 0 ? (
        <section className={`${WRAP} pt-16 sm:pt-20`}>
          <SectionHead eyebrow="Shorts and clips" title="The short version." href="/browse" linkLabel="More to watch" />
          <div className="mt-7 flex snap-x gap-4 overflow-x-auto pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {shorts.map((v) => (
              <Link key={v.id} href={`/watch/${v.id}`} className="group w-[46vw] max-w-[230px] shrink-0 snap-start sm:w-[210px]">
                <div className="relative aspect-[9/16] overflow-hidden bg-itv-surface2">
                  <Art src={v.thumbnail_url} className="h-full w-full object-center transition-transform duration-300 group-hover:scale-[1.04]" />
                  {v.duration_seconds ? (
                    <span className="absolute bottom-2.5 right-2.5 bg-itv-bg px-1.5 py-0.5 font-mono text-[12px] tabular-nums">
                      {formatDuration(v.duration_seconds)}
                    </span>
                  ) : null}
                </div>
                <h3 className="mt-3 line-clamp-2 text-[15px] font-semibold leading-snug group-hover:text-itv-accent">
                  {cleanTitle(v.title)}
                </h3>
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      {/* live channels */}
      {channels.length > 0 ? (
        <section className="mt-16 bg-itv-surface py-14 sm:mt-20">
          <div className={`${WRAP} flex flex-wrap items-center gap-x-12 gap-y-8`}>
            <div className="flex-[1_1_340px]">
              <p className="itv-eyebrow text-itv-accent">Live TV · Free · No sign-up</p>
              <h2 className="mt-2 font-display text-[clamp(2.5rem,5vw,4rem)] font-bold leading-[0.95]">
                Always on.
                <br />
                {channels.length} {channels.length === 1 ? "channel" : "channels"}.
              </h2>
              <p className="mt-3.5 max-w-md text-[17px] leading-relaxed text-itv-muted">
                Tune in like TV. Pick a channel and it is already playing.
              </p>
              <Link href="/live" className="mt-6 inline-block bg-itv-accent px-6 py-3.5 text-[16px] font-bold text-itv-on-accent hover:bg-itv-accent-strong">
                Open the guide ↗
              </Link>
            </div>
            <ul className="min-w-0 flex-[2_1_520px]">
              {channels.slice(0, 6).map((c) => (
                <li key={c.id} className="border-t border-itv-border last:border-b">
                  <Link href={`/live/${c.slug}`} className="group flex items-center gap-5 py-4">
                    <span className="w-12 shrink-0 font-display text-[40px] font-extrabold leading-none tabular-nums text-itv-faint group-hover:text-itv-text">
                      {String(c.number ?? 0).padStart(2, "0")}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[19px] font-bold">{c.current_show ?? c.name}</span>
                      <span className="mt-0.5 block truncate text-[13px] text-itv-muted">
                        {c.current_show ? c.name : "Nothing scheduled right now"}
                      </span>
                    </span>
                    <span className={`itv-eyebrow shrink-0 ${c.current_show ? "text-itv-accent" : ""}`}>
                      {c.current_show ? "On now ↗" : "Off air"}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </section>
      ) : null}

      {/* channels */}
      {channels.length > 0 ? (
        <section className={`${WRAP} pt-16 sm:pt-20`}>
          <SectionHead eyebrow="Influence TV channels" title="Find your channel." href="/live" linkLabel="All channels" />
          <div className="mt-7 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
            {channels.map((c) => (
              <ChannelTile key={c.id} c={c} href={`/live/${c.slug}`} />
            ))}
          </div>
        </section>
      ) : null}

      {/* on-demand channels */}
      {onDemandChannels.length > 0 ? (
        <section className={`${WRAP} pt-16 sm:pt-20`}>
          <SectionHead eyebrow="Watch any time" title="On-demand channels." href="/browse" linkLabel="On Demand" />
          <div className="mt-7 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
            {onDemandChannels.map((c) => (
              <ChannelTile key={c.id} c={c} href={`/browse?channel=${c.slug}`} />
            ))}
          </div>
        </section>
      ) : null}

      {/* shows */}
      <section className={`${WRAP} pt-16 sm:pt-20`}>
        <SectionHead eyebrow="Originals" title="Shows on the network." href="/browse" linkLabel="On Demand" />
        <div className="mt-7 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
          {SHOWS.map((show) => (
            <Link key={show.slug} href={showHref(show, channels)} className="group block">
              <span className="relative block aspect-square overflow-hidden bg-itv-surface2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={show.poster}
                  alt=""
                  loading="lazy"
                  className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.05]"
                />
              </span>
              <span className="mt-3 block font-display text-[20px] font-bold leading-tight">{show.title}</span>
              <span className="mt-1 block text-[13px] leading-snug text-itv-muted">{show.tagline}</span>
            </Link>
          ))}
        </div>
      </section>

      {/* closing call */}
      <section className={`${WRAP} pt-16 sm:pt-20`}>
        <div className="flex flex-wrap items-end justify-between gap-6 border-t border-itv-border pt-8">
          <div>
            <p className="itv-eyebrow">Free to watch</p>
            <h2 className="mt-1.5 font-display text-[clamp(2.25rem,4.5vw,3.5rem)] font-bold leading-[0.95]">
              Take it to the big screen.
            </h2>
            <p className="mt-3 max-w-lg text-[16px] leading-relaxed text-itv-muted">
              Create a free account to keep your place, then link your TV with a code. No card needed.
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Link href="/register" className="bg-itv-accent px-6 py-3.5 text-[16px] font-bold text-itv-on-accent hover:bg-itv-accent-strong">
              Create free account
            </Link>
            <Link href="/activate" className="border border-itv-border px-6 py-3.5 text-[16px] font-semibold hover:border-itv-muted">
              Activate a TV
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
