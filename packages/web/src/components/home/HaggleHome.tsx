"use client";

import Link from "next/link";
import useSWR from "swr";
import { swrFetcher } from "@/lib/api";
import { eventWhen, type EventCard } from "@/lib/events";

interface LiveItem {
  id: string;
  title: string | null;
  seller_name: string;
  seller_id: string;
  channel_slug: string | null;
  channel_name: string | null;
  auction_title: string | null;
  auction_image: string | null;
}
interface Upcoming {
  id: string;
  title: string | null;
  starts_at: string;
  seller_name: string;
  image: string | null;
  items: number;
}
interface Seller {
  id: string;
  name: string;
  avatar_url: string | null;
  image: string | null;
  followers: number;
  rating: number | null;
}

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/**
 * Haggle TV on the home page: auctions live right now, the next shows, and
 * sellers to follow. With nothing live or coming up, it invites sellers instead.
 */
export function HaggleHome({ wrap }: { wrap: string }) {
  const { data } = useSWR<{ live: LiveItem[]; upcoming: Upcoming[]; sellers: Seller[]; events?: EventCard[] }>("/api/shop/home-promo", swrFetcher, {
    refreshInterval: 60000,
    shouldRetryOnError: false,
  });
  if (!data) return null;
  const { live, upcoming, sellers } = data;
  const events = data.events ?? [];
  const empty = !live.length && !upcoming.length && !events.length;

  return (
    <section className={`${wrap} pt-16 sm:pt-20`} aria-labelledby="haggle-home">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="itv-eyebrow text-itv-accent">Haggle TV · Live shopping</p>
          <h2 id="haggle-home" className="mt-2 font-display text-[clamp(1.75rem,3.5vw,2.75rem)] font-extrabold leading-none">
            {live.length ? "Bidding live right now." : "Live auctions and deals."}
          </h2>
        </div>
        <Link href="/shop/shows" className="text-[14px] font-semibold text-itv-accent hover:underline">
          All shows →
        </Link>
      </div>

      {events.length > 0 && (
        <div className="mt-7 grid gap-4 md:grid-cols-[2fr_1fr]">
          <Link href={`/events/${events[0].slug}`} className="group relative block overflow-hidden border border-itv-accent bg-itv-surface">
            <div className="relative aspect-[21/9] bg-itv-surface2">
              {events[0].coverUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={events[0].coverUrl} alt="" className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.02]" />
              ) : null}
              <span className={`absolute left-3 top-3 px-2 py-1 text-[11px] font-extrabold uppercase tracking-[1px] ${events[0].phase === "live" ? "bg-itv-accent text-itv-on-accent" : "bg-black/70 text-white"}`}>
                {events[0].phase === "live" ? "Live now" : "Event"}
              </span>
            </div>
            <div className="p-4">
              <p className="text-[12px] font-bold text-itv-cyan">{eventWhen(events[0].startsAt)}</p>
              <p className="mt-1 text-[18px] font-extrabold leading-snug group-hover:text-itv-accent">{events[0].title}</p>
              {events[0].sellers.length > 0 && <p className="text-xs text-itv-muted">with {events[0].sellers.map((s) => s.name).join(", ")}</p>}
              <p className="mt-2 text-[13px] font-semibold text-itv-accent">{events[0].phase === "live" ? "Watch live →" : "RSVP free →"}</p>
            </div>
          </Link>
          <div className="flex flex-col gap-3">
            {events.slice(1, 4).map((e) => (
              <Link key={e.id} href={`/events/${e.slug}`} className="group flex gap-3 border border-itv-border bg-itv-surface p-2 hover:border-itv-cyan">
                <div className="aspect-video w-28 shrink-0 bg-itv-surface2">
                  {e.coverUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={e.coverUrl} alt="" className="h-full w-full object-cover" />
                  ) : null}
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] font-bold text-itv-cyan">{e.phase === "live" ? "Live now" : eventWhen(e.startsAt)}</p>
                  <p className="line-clamp-2 text-[14px] font-bold group-hover:text-itv-accent">{e.title}</p>
                </div>
              </Link>
            ))}
            <Link href="/events" className="text-[13px] font-semibold text-itv-accent hover:underline">All events →</Link>
          </div>
        </div>
      )}

      {live.length > 0 && (
        <div className="mt-7 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {live.map((l) => (
            <Link key={l.id} href={`/live/${l.channel_slug}`} className="group relative block overflow-hidden border border-itv-accent bg-itv-surface">
              <div className="relative aspect-video bg-itv-surface2">
                {l.auction_image ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={l.auction_image} alt="" className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.04]" />
                ) : null}
                <span className="absolute left-2 top-2 flex items-center gap-1.5 bg-itv-accent px-2 py-1 text-[11px] font-extrabold uppercase tracking-[1px] text-itv-on-accent">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" /> Live
                </span>
              </div>
              <div className="p-3">
                <p className="line-clamp-1 text-[15px] font-bold group-hover:text-itv-accent">
                  {l.auction_title ? `Bidding on: ${l.auction_title}` : l.title ?? `${l.seller_name} is live`}
                </p>
                <p className="text-xs text-itv-muted">
                  {l.seller_name}
                  {l.channel_name ? ` · ${l.channel_name}` : ""}
                </p>
              </div>
            </Link>
          ))}
        </div>
      )}

      {upcoming.length > 0 && (
        <>
          <p className="mt-9 text-[12px] font-extrabold uppercase tracking-[1px] text-itv-cyan">Coming up</p>
          <div className="mt-3 flex snap-x gap-4 overflow-x-auto pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {upcoming.map((u) => (
              <Link key={u.id} href={`/shop/shows/${u.id}`} className="group w-[70vw] max-w-[280px] shrink-0 snap-start border border-itv-border bg-itv-surface hover:border-itv-cyan">
                <div className="aspect-video bg-itv-surface2">
                  {u.image ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={u.image} alt="" className="h-full w-full object-cover" />
                  ) : null}
                </div>
                <div className="p-3">
                  <p className="text-[11px] font-bold text-itv-cyan">{when(u.starts_at)}</p>
                  <p className="mt-1 line-clamp-1 text-[14px] font-bold">{u.title ?? `${u.seller_name}'s show`}</p>
                  <p className="text-xs text-itv-muted">
                    {u.seller_name}
                    {u.items ? ` · ${u.items} item${u.items === 1 ? "" : "s"} · pre-bid now` : ""}
                  </p>
                </div>
              </Link>
            ))}
          </div>
        </>
      )}

      {sellers.length > 0 && (
        <>
          <p className="mt-9 text-[12px] font-extrabold uppercase tracking-[1px] text-itv-muted">Sellers to follow</p>
          <div className="mt-3 flex gap-5 overflow-x-auto pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {sellers.map((s) => (
              <Link key={s.id} href={`/shop/${s.id}`} className="group w-[120px] shrink-0 text-center">
                <div className="mx-auto h-[96px] w-[96px] overflow-hidden rounded-full border-2 border-itv-border bg-itv-surface2 group-hover:border-itv-accent">
                  {s.avatar_url || s.image ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={(s.avatar_url || s.image)!} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <span className="grid h-full w-full place-items-center font-display text-2xl">{s.name.slice(0, 1)}</span>
                  )}
                </div>
                <p className="mt-2 line-clamp-1 text-[13px] font-semibold group-hover:text-itv-accent">{s.name}</p>
                <p className="text-[11px] text-itv-muted">
                  {s.rating ? `★ ${s.rating.toFixed(1)}` : ""}
                  {s.rating && s.followers ? " · " : ""}
                  {s.followers ? `${s.followers} follower${s.followers === 1 ? "" : "s"}` : ""}
                </p>
              </Link>
            ))}
          </div>
        </>
      )}

      {empty && (
        <div className="mt-7 overflow-hidden border border-itv-border bg-itv-surface">
          <Link href="/shop/shows" className="group relative block aspect-video overflow-hidden sm:aspect-[21/9]" aria-label="Haggle TV live shopping">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/art/channels/haggle-tv-banner.jpg"
              alt="Haggle TV live shopping"
              className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.02]"
            />
          </Link>
          <div className="flex flex-wrap items-center justify-between gap-4 p-5">
          <p className="max-w-xl text-[15px] text-itv-muted">
            Sell live on Influence TV: auctions, flash sales and giveaways, streamed to TV, phones and Facebook.
          </p>
          <div className="flex gap-3">
            <Link href="/shop" className="border border-itv-border px-4 py-2.5 text-[13px] font-bold">
              Shop now
            </Link>
            <Link href="/sell" className="bg-itv-accent px-4 py-2.5 text-[13px] font-bold text-itv-on-accent">
              Start selling
            </Link>
          </div>
          </div>
        </div>
      )}
    </section>
  );
}
