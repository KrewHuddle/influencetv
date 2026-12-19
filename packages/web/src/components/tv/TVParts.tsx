"use client";
import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { formatDuration } from "@/lib/constants";
import { SHOWS, showHref } from "@/lib/shows";

export interface TVVideo {
  id: string;
  title: string;
  description?: string | null;
  thumbnail_url?: string | null;
  creator_name?: string | null;
  duration_seconds?: number | null;
  genre?: string | null;
}
export interface TVChannel {
  id: string;
  name: string;
  slug: string;
  number?: number | null;
  genre?: string | null;
  thumbnail_url?: string | null;
  banner_url?: string | null;
  current_show?: string | null;
  is_main?: boolean;
  mode?: "live" | "on_demand" | "playlist";
}
/** What the top of the screen describes: whatever tile is selected. */
export interface Spot {
  eyebrow: string;
  title: string;
  blurb?: string | null;
  image?: string | null;
  /** Cover art shown whole at the right when there is no wide image. */
  poster?: string | null;
  meta?: string;
}

export const tvSwr = { shouldRetryOnError: false, revalidateOnFocus: false } as const;

/** Drop trailing hashtags ("… #shorts") from a title for display. */
export const cleanTitle = (t: string) => t.replace(/(\s+#[\w-]+)+\s*$/u, "").trim() || t;
const chNo = (c: TVChannel) => String(c.number ?? 0).padStart(2, "0");

export const videoSpot = (v: TVVideo, lead = false): Spot => ({
  eyebrow: [lead ? "The headliner" : null, v.creator_name, v.genre].filter(Boolean).join(" · ") || "On demand",
  title: cleanTitle(v.title),
  blurb: v.description,
  image: v.thumbnail_url,
  meta: v.duration_seconds ? formatDuration(v.duration_seconds) : undefined,
});
export const channelSpot = (c: TVChannel): Spot => ({
  eyebrow: c.current_show ? `On now · CH ${chNo(c)}` : `CH ${chNo(c)} · Off air`,
  title: c.current_show ?? c.name,
  meta: c.current_show ? c.name : c.genre ?? undefined,
  blurb: c.current_show ? null : "Nothing scheduled right now.",
  image: c.banner_url,
  // Cover art is square; stretched across the screen it crops to a blur of lettering.
  poster: c.banner_url ? null : c.thumbnail_url,
});

export function Art({ src, className = "" }: { src?: string | null; className?: string }) {
  const [broken, setBroken] = useState(false);
  if (!src || broken) return <div aria-hidden className={`bg-itv-surface2 ${className}`} />;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" onError={() => setBroken(true)} className={`object-cover ${className}`} />;
}

// The same destinations, in the same order, as the website's main menu, plus search.
const NAV = [
  { href: "/tv", label: "Home" },
  { href: "/tv/live", label: "Live TV" },
  { href: "/tv/browse", label: "On Demand" },
  { href: "/tv/search", label: "Search" },
] as const;

/** Wordmark and main menu, across the top of every TV browsing screen. */
export function TVTopBar() {
  const path = usePathname();
  return (
    <div className="absolute inset-x-[5vw] top-[2.6vw] z-10 flex items-center gap-[3.5vw]">
      <div className="flex items-center gap-[0.8vw] leading-none">
        <svg viewBox="0 0 512 512" aria-hidden className="h-[3vw] w-[3vw] shrink-0">
          <rect x="24" y="24" width="464" height="464" rx="20" fill="#373d40" />
          <rect x="88" y="84" width="98" height="314" fill="#ef00d8" />
          <path d="M215 84h70l87 124V84h55v314h-62l-95-130v130h-55z" fill="#ef00d8" />
        </svg>
        <div>
          <span className="block font-display text-[2vw] font-bold uppercase tracking-[-0.02em]">
            Influence <span className="text-itv-accent">TV</span>
          </span>
          <span className="mt-[0.2vw] block text-[0.6vw] font-semibold uppercase tracking-[0.5em] text-itv-cyan">Network</span>
        </div>
      </div>
      <nav data-tv-row aria-label="Main" className="flex items-center gap-[1vw]">
        {NAV.map((n) => {
          const on = n.href === "/tv" ? path === "/tv" : path.startsWith(n.href);
          return (
            <Link
              key={n.href}
              href={n.href}
              data-tv=""
              aria-current={on ? "page" : undefined}
              className={`tv-flat border-b-[0.2vw] px-[1vw] py-[0.5vw] text-[1.3vw] font-semibold ${
                on ? "border-itv-accent text-itv-text" : "border-transparent text-itv-muted"
              } focus:bg-white focus:text-black`}
            >
              {n.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

/** The fixed top of a browsing screen: artwork and words for the selected tile. */
export function Spotlight({ spot, fallbackTitle, tall = true }: { spot: Spot | null; fallbackTitle: string; tall?: boolean }) {
  return (
    <header className={`relative shrink-0 overflow-hidden ${tall ? "h-[50vh]" : "h-[36vh]"}`}>
      <Art key={spot?.image ?? "none"} src={spot?.image} className="absolute inset-0 h-full w-full animate-rise" />
      <div aria-hidden className="absolute inset-0 bg-gradient-to-r from-itv-bg via-itv-bg/75 to-transparent" />
      <div aria-hidden className="absolute inset-x-0 top-0 h-[9vw] bg-gradient-to-b from-itv-bg/90 to-transparent" />
      <div aria-hidden className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-itv-bg to-transparent" />
      {!spot?.image && spot?.poster ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={spot.poster}
          src={spot.poster}
          alt=""
          onError={(e) => { e.currentTarget.style.display = "none"; }}
          className="absolute bottom-[1.6vw] right-[5vw] h-[78%] w-auto max-w-[36vw] animate-rise bg-itv-bg object-contain"
        />
      ) : null}
      <TVTopBar />
      <div className="absolute bottom-[1.6vw] left-[5vw] max-w-[54vw]">
        <p className="itv-eyebrow text-[1vw]">{spot?.eyebrow ?? "Stories. Culture. Faith. Life."}</p>
        <h1 className={`mt-[0.6vw] line-clamp-2 font-display font-extrabold leading-[0.9] tracking-[-0.02em] ${tall ? "text-[4.4vw]" : "text-[3.6vw]"}`}>
          {spot?.title ?? fallbackTitle}
        </h1>
        {spot?.meta ? <p className="mt-[0.8vw] text-[1.25vw] text-itv-muted">{spot.meta}</p> : null}
        {spot?.blurb ? <p className="mt-[0.5vw] line-clamp-2 text-[1.3vw] leading-snug text-white/85">{spot.blurb}</p> : null}
      </div>
    </header>
  );
}

/** The scrolling area under the spotlight. */
export function Rows({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto pb-[45vh] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">{children}</div>
  );
}

export function Row({ eyebrow, title, children }: { eyebrow?: string; title: string; children: React.ReactNode }) {
  return (
    <section data-tv-section className="pt-[1.4vw]">
      <div className="px-[5vw]">
        {eyebrow ? <p className="itv-eyebrow text-[0.85vw]">{eyebrow}</p> : null}
        <h2 className="mt-[0.2vw] font-display text-[2.1vw] font-bold leading-none">{title}</h2>
      </div>
      {/* padding leaves room for the focus frame and lift at the row's edges */}
      <div data-tv-row className="flex gap-[1.2vw] overflow-x-auto px-[5vw] py-[1.1vw] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {children}
      </div>
    </section>
  );
}

function Length({ seconds }: { seconds?: number | null }) {
  if (!seconds) return null;
  return (
    <span className="absolute right-[0.6vw] top-[0.6vw] bg-black/80 px-[0.4vw] py-[0.1vw] font-mono text-[0.85vw] tabular-nums">
      {formatDuration(seconds)}
    </span>
  );
}

/** Widescreen titles. */
export function VideoRow(props: { eyebrow?: string; title: string; videos: TVVideo[]; onSpot: (s: Spot) => void; start?: boolean; lead?: boolean }) {
  const { videos, onSpot, start, lead, ...head } = props;
  return (
    <Row {...head}>
      {videos.map((v, i) => (
        <Link
          key={v.id}
          href={`/tv/watch/${v.id}`}
          data-tv={start && i === 0 ? "start" : ""}
          onFocus={() => onSpot(videoSpot(v, lead && i === 0))}
          className="relative block aspect-video w-[21vw] shrink-0 overflow-hidden bg-itv-surface2"
        >
          <Art src={v.thumbnail_url} className="h-full w-full" />
          <span aria-hidden className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/85 to-transparent" />
          <span className="absolute inset-x-[0.8vw] bottom-[0.6vw] line-clamp-2 text-[1.05vw] font-semibold leading-tight">{cleanTitle(v.title)}</span>
          <Length seconds={v.duration_seconds} />
        </Link>
      ))}
    </Row>
  );
}

/** Portrait titles (Shorts, phone-shot clips): tall tiles, as on the website. */
export function TallRow(props: { eyebrow?: string; title: string; videos: TVVideo[]; onSpot: (s: Spot) => void }) {
  const { videos, onSpot, ...head } = props;
  return (
    <Row {...head}>
      {videos.map((v) => (
        <Link
          key={v.id}
          href={`/tv/watch/${v.id}`}
          data-tv=""
          onFocus={() => onSpot(videoSpot(v))}
          className="relative block aspect-[9/16] w-[11.5vw] shrink-0 overflow-hidden bg-itv-surface2"
        >
          <Art src={v.thumbnail_url} className="h-full w-full object-center" />
          <span aria-hidden className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/90 to-transparent" />
          <span className="absolute inset-x-[0.7vw] bottom-[0.6vw] line-clamp-3 text-[0.95vw] font-semibold leading-tight">{cleanTitle(v.title)}</span>
          <Length seconds={v.duration_seconds} />
        </Link>
      ))}
    </Row>
  );
}

/** What is on each channel right now. */
export function LiveRow(props: { eyebrow?: string; title: string; channels: TVChannel[]; onSpot: (s: Spot) => void; start?: boolean }) {
  const { channels, onSpot, start, ...head } = props;
  return (
    <Row {...head}>
      {channels.map((c, i) => (
        <Link
          key={c.id}
          href={`/tv/live/${c.slug}`}
          data-tv={start && i === 0 ? "start" : ""}
          onFocus={() => onSpot(channelSpot(c))}
          className="flex h-[8.5vw] w-[26vw] shrink-0 items-stretch bg-itv-surface"
        >
          <span className="grid w-[7vw] shrink-0 place-items-center overflow-hidden bg-itv-surface2">
            {c.thumbnail_url ? (
              <Art src={c.thumbnail_url} className="h-full w-full" />
            ) : (
              <span className="font-display text-[3.2vw] font-extrabold tabular-nums text-itv-faint">{chNo(c)}</span>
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
            <span className="mt-[0.4vw] truncate text-[1.25vw] font-semibold">{c.current_show ?? c.name}</span>
            <span className="mt-[0.1vw] truncate text-[1vw] text-itv-muted">{c.current_show ? c.name : "Nothing scheduled right now"}</span>
          </span>
        </Link>
      ))}
    </Row>
  );
}

/** Channel posters: "Find your channel." */
export function ChannelRow(props: { eyebrow?: string; title: string; channels: TVChannel[]; onSpot: (s: Spot) => void; start?: boolean; onDemand?: boolean }) {
  const { channels, onSpot, start, onDemand, ...head } = props;
  return (
    <Row {...head}>
      {channels.map((c, i) => (
        <Link
          key={c.id}
          href={onDemand ? "/tv/browse" : `/tv/live/${c.slug}`}
          data-tv={start && i === 0 ? "start" : ""}
          onFocus={() => onSpot(channelSpot(c))}
          className="relative flex aspect-square w-[16vw] shrink-0 flex-col justify-end overflow-hidden bg-itv-surface p-[1vw]"
        >
          {c.thumbnail_url ? (
            // Cover art carries the channel's own title, so only tag the number.
            // The name sits underneath and shows if the cover fails to load.
            <>
              <span className="relative font-display text-[1.9vw] font-bold leading-[0.95]">{c.name}</span>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={c.thumbnail_url}
                alt=""
                onError={(e) => { e.currentTarget.style.display = "none"; }}
                className="absolute inset-0 h-full w-full bg-itv-bg object-cover"
              />
              <span className="absolute left-0 top-0 bg-black/80 px-[0.6vw] py-[0.3vw] text-[0.85vw] font-bold">CH {c.number ?? "—"}</span>
            </>
          ) : (
            <>
              {c.banner_url ? (
                <Art src={c.banner_url} className="absolute inset-0 h-full w-full" />
              ) : (
                <span aria-hidden className="absolute right-[0.6vw] top-[0.2vw] font-display text-[6.5vw] font-extrabold leading-none tabular-nums text-itv-surface3">
                  {chNo(c)}
                </span>
              )}
              <span aria-hidden className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/20 to-transparent" />
              <span className="relative font-display text-[1.9vw] font-bold leading-[0.95]">{c.name}</span>
              <span className="relative mt-[0.4vw] text-[0.9vw] text-white/70">
                CH {c.number ?? "—"}
                {c.genre ? ` · ${c.genre}` : ""}
              </span>
            </>
          )}
        </Link>
      ))}
    </Row>
  );
}

/** Show posters: "Shows on the network." */
export function ShowRow(props: { eyebrow?: string; title: string; channels: TVChannel[]; onSpot: (s: Spot) => void }) {
  const { channels, onSpot, ...head } = props;
  return (
    <Row {...head}>
      {SHOWS.map((show) => (
        <Link
          key={show.slug}
          href={showHref(show, channels, "/tv")}
          data-tv=""
          onFocus={() => onSpot({ eyebrow: show.host, title: show.title, blurb: show.tagline, poster: show.poster })}
          className="relative block aspect-square w-[16vw] shrink-0 overflow-hidden bg-itv-surface"
        >
          <span className="sr-only">{show.title}</span>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={show.poster} alt="" className="absolute inset-0 h-full w-full object-cover" />
        </Link>
      ))}
    </Row>
  );
}

export interface TVShow {
  id: string;
  title: string;
  slug: string;
  description?: string | null;
  image_url?: string | null;
  banner_url?: string | null;
  channel_name?: string | null;
  episode_count?: number;
}

/** Shows (Show → Season → Episodes), poster tiles. */
export function ShowsRow(props: { eyebrow?: string; title: string; shows: TVShow[]; onSpot: (s: Spot) => void }) {
  const { shows, onSpot, ...head } = props;
  return (
    <Row {...head}>
      {shows.map((s) => (
        <Link
          key={s.id}
          href={`/tv/show/${s.slug}`}
          data-tv=""
          onFocus={() =>
            onSpot({
              eyebrow: [s.channel_name, s.episode_count ? `${s.episode_count} episodes` : null].filter(Boolean).join(" · ") || "Show",
              title: s.title,
              blurb: s.description,
              image: s.banner_url,
              poster: s.banner_url ? null : s.image_url,
            })
          }
          className="relative block aspect-[2/3] w-[12vw] shrink-0 overflow-hidden bg-itv-surface2"
        >
          <Art src={s.image_url} className="h-full w-full" />
          <span aria-hidden className="absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-black/85 to-transparent" />
          <span className="absolute inset-x-[0.7vw] bottom-[0.6vw] line-clamp-2 text-[1vw] font-semibold leading-tight">{s.title}</span>
        </Link>
      ))}
    </Row>
  );
}

/** Part-watched titles, with how far along each is. */
export function ResumeRow(props: {
  eyebrow?: string;
  title: string;
  items: { id: string; title: string; thumbnail_url?: string | null; subtitle?: string | null; position: number; duration: number }[];
  onSpot: (s: Spot) => void;
}) {
  const { items, onSpot, ...head } = props;
  return (
    <Row {...head}>
      {items.map((v) => (
        <Link
          key={v.id}
          href={`/tv/watch/${v.id}`}
          data-tv=""
          onFocus={() => onSpot({ eyebrow: v.subtitle ?? "Continue watching", title: cleanTitle(v.title), image: v.thumbnail_url })}
          className="relative block aspect-video w-[21vw] shrink-0 overflow-hidden bg-itv-surface2"
        >
          <Art src={v.thumbnail_url} className="h-full w-full" />
          <span aria-hidden className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/85 to-transparent" />
          <span className="absolute inset-x-[0.8vw] bottom-[0.9vw] line-clamp-2 text-[1.05vw] font-semibold leading-tight">{cleanTitle(v.title)}</span>
          {v.duration > 0 ? (
            <span className="absolute inset-x-0 bottom-0 h-[0.3vw] bg-white/25">
              <span className="block h-full bg-itv-accent" style={{ width: `${Math.min(100, (v.position / v.duration) * 100)}%` }} />
            </span>
          ) : null}
        </Link>
      ))}
    </Row>
  );
}

export interface TVHaggle {
  events?: Array<{ id: string; slug: string; title: string; tagline: string | null; coverUrl: string | null; startsAt: string; phase: "upcoming" | "live" | "ended"; channelSlug: string | null; sellers: Array<{ name: string }> }>;
  live: Array<{ id: string; title: string | null; seller_name: string; channel_slug: string | null; channel_name: string | null; auction_title: string | null; auction_image: string | null }>;
  upcoming: Array<{ id: string; title: string | null; starts_at: string; seller_name: string; image: string | null; items: number }>;
}

/** Haggle TV on the TV home: live auctions to jump into, and the next shows. */
export function HaggleRow(props: { promo: TVHaggle; onSpot: (s: Spot) => void }) {
  const { promo, onSpot } = props;
  const when = (iso: string) =>
    new Date(iso).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  if (!promo.live.length && !promo.upcoming.length)
    return (
      <Row eyebrow="Haggle TV · Live shopping" title="Live auctions and deals.">
        <button
          type="button"
          data-tv=""
          onFocus={() =>
            onSpot({
              eyebrow: "Haggle TV",
              title: "Live auctions and deals.",
              blurb: "Bid live, grab flash deals and win giveaways. See upcoming shows or start selling at influencetvnetwork.com/shop/shows.",
              image: null,
            })
          }
          className="relative flex aspect-video w-[21vw] shrink-0 flex-col justify-end overflow-hidden bg-gradient-to-br from-itv-accent/40 to-itv-surface2 p-[1vw] text-left"
        >
          <span className="text-[0.85vw] font-extrabold uppercase tracking-widest text-itv-accent">Haggle TV</span>
          <span className="mt-[0.3vw] text-[1.3vw] font-bold leading-tight">Live auctions and deals</span>
          <span className="mt-[0.3vw] text-[0.9vw] text-white/70">influencetvnetwork.com/shop/shows</span>
        </button>
      </Row>
    );
  return (
    <Row eyebrow="Haggle TV · Live shopping" title={promo.live.length ? "Bidding live right now." : "Live auctions coming up."}>
      {promo.live.map((l) => (
        <Link
          key={l.id}
          href={`/tv/live/${l.channel_slug}`}
          data-tv=""
          onFocus={() =>
            onSpot({
              eyebrow: "Haggle TV · Live now",
              title: l.auction_title ?? l.title ?? `${l.seller_name} is live`,
              blurb: `Scan the code on screen to bid from your phone. ${l.seller_name}${l.channel_name ? ` on ${l.channel_name}` : ""}.`,
              image: l.auction_image,
            })
          }
          className="relative block aspect-video w-[21vw] shrink-0 overflow-hidden bg-itv-surface2 outline outline-[0.2vw] outline-itv-accent"
        >
          <Art src={l.auction_image} className="h-full w-full" />
          <span className="absolute left-[0.6vw] top-[0.6vw] bg-itv-accent px-[0.6vw] py-[0.2vw] text-[0.85vw] font-extrabold uppercase text-itv-on-accent">● Live</span>
          <span aria-hidden className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/85 to-transparent" />
          <span className="absolute inset-x-[0.8vw] bottom-[0.6vw] line-clamp-2 text-[1.05vw] font-semibold leading-tight">
            {l.auction_title ?? l.title ?? l.seller_name}
          </span>
        </Link>
      ))}
      {promo.upcoming.map((u) => (
        <button
          key={u.id}
          type="button"
          data-tv=""
          onFocus={() =>
            onSpot({
              eyebrow: `Haggle TV · ${when(u.starts_at)}`,
              title: u.title ?? `${u.seller_name}'s show`,
              blurb: `${u.seller_name}${u.items ? ` · ${u.items} items` : ""}. Pre-bid and follow at influencetvnetwork.com/shop/shows.`,
              image: u.image,
            })
          }
          className="relative block aspect-video w-[21vw] shrink-0 overflow-hidden bg-itv-surface2 text-left"
        >
          <Art src={u.image} className="h-full w-full opacity-70" />
          <span className="absolute left-[0.6vw] top-[0.6vw] bg-itv-cyan px-[0.6vw] py-[0.2vw] text-[0.85vw] font-extrabold uppercase text-black">{when(u.starts_at)}</span>
          <span aria-hidden className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/85 to-transparent" />
          <span className="absolute inset-x-[0.8vw] bottom-[0.6vw] line-clamp-2 text-[1.05vw] font-semibold leading-tight">{u.title ?? u.seller_name}</span>
        </button>
      ))}
    </Row>
  );
}

/** Haggle TV events (launch nights, showcases) on the TV home: watch live ones, RSVP to the next from a phone. */
export function EventsRow(props: { promo: TVHaggle; onSpot: (s: Spot) => void }) {
  const events = (props.promo.events ?? []).filter((e) => e.phase !== "ended");
  if (!events.length) return null;
  const when = (iso: string) =>
    new Date(iso).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const live = events.some((e) => e.phase === "live");
  return (
    <Row eyebrow="Haggle TV · Events" title={live ? "Live event now." : "Coming up on Haggle TV."}>
      {events.map((e) => {
        const who = e.sellers.map((s) => s.name).join(", ");
        const spot: Spot = {
          eyebrow: e.phase === "live" ? "Haggle TV · Live now" : `Haggle TV · ${when(e.startsAt)}`,
          title: e.title,
          blurb:
            e.phase === "live"
              ? `${who ? `With ${who}. ` : ""}Press select to watch. Scan the code on screen to buy from your phone.`
              : `${e.tagline ? e.tagline + " " : ""}${who ? `With ${who}. ` : ""}RSVP free for a reminder at influencetvnetwork.com/events/${e.slug}`,
          image: e.coverUrl,
        };
        const inner = (
          <>
            <Art src={e.coverUrl} className={`h-full w-full ${e.phase === "live" ? "" : "opacity-80"}`} />
            <span
              className={`absolute left-[0.6vw] top-[0.6vw] px-[0.6vw] py-[0.2vw] text-[0.85vw] font-extrabold uppercase ${
                e.phase === "live" ? "bg-itv-accent text-itv-on-accent" : "bg-itv-cyan text-black"
              }`}
            >
              {e.phase === "live" ? "● Live" : when(e.startsAt)}
            </span>
            <span aria-hidden className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/85 to-transparent" />
            <span className="absolute inset-x-[0.8vw] bottom-[0.6vw] line-clamp-2 text-[1.05vw] font-semibold leading-tight">{e.title}</span>
          </>
        );
        return e.phase === "live" ? (
          <Link
            key={e.id}
            href={`/tv/live/${e.channelSlug ?? "haggle-tv"}`}
            data-tv=""
            onFocus={() => props.onSpot(spot)}
            className="relative block aspect-video w-[21vw] shrink-0 overflow-hidden bg-itv-surface2 outline outline-[0.2vw] outline-itv-accent"
          >
            {inner}
          </Link>
        ) : (
          <button
            key={e.id}
            type="button"
            data-tv=""
            onFocus={() => props.onSpot(spot)}
            className="relative block aspect-video w-[21vw] shrink-0 overflow-hidden bg-itv-surface2 text-left"
          >
            {inner}
          </button>
        );
      })}
    </Row>
  );
}
