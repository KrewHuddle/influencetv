"use client";

import Link from "next/link";
import useSWR from "swr";
import { swrFetcher } from "@/lib/api";
import { FollowSellerButton } from "@/components/shop/FollowSellerButton";

interface Show {
  id: string;
  title: string | null;
  description: string | null;
  starts_at: string | null;
  status: "live" | "scheduled";
  seller_id: string;
  seller_name: string;
  avatar_url: string | null;
  channel_slug: string | null;
  channel_name: string | null;
  followers: number;
  following: boolean;
  rating?: number | null;
  ratings?: number;
}
interface Replay {
  id: string;
  title: string | null;
  seller_name: string;
  video_id: string;
  thumbnail_url: string | null;
  ended_at: string;
}

const when = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
    : "Soon";

function ShowRow({ s }: { s: Show }) {
  const watch = s.channel_slug ? `/live/${s.channel_slug}` : `/shop/${s.seller_id}`;
  return (
    <li className="flex flex-wrap items-center gap-4 border border-itv-border bg-itv-surface p-4">
      <div className="min-w-[14rem] flex-1">
        <p className={`text-[11px] font-extrabold uppercase tracking-[1px] ${s.status === "live" ? "text-itv-accent" : "text-itv-cyan"}`}>
          {s.status === "live" ? "● Live now" : when(s.starts_at)}
          {s.channel_name ? ` · ${s.channel_name}` : ""}
        </p>
        <Link href={`/shop/shows/${s.id}`} className="mt-1 block text-[15px] font-bold hover:underline">
          {s.title ?? `${s.seller_name}'s show`}
        </Link>
        <p className="text-sm text-itv-muted">
          <Link href={`/shop/${s.seller_id}`} className="hover:underline">
            {s.seller_name}
          </Link>
          {s.rating ? ` · ★ ${s.rating.toFixed(1)} (${s.ratings})` : ""}
          {s.description ? ` — ${s.description}` : ""}
        </p>
      </div>
      <FollowSellerButton sellerId={s.seller_id} initial={{ following: s.following, followers: s.followers }} />
      {s.status === "live" && (
        <Link href={watch} className="bg-itv-accent px-4 py-2 text-[11px] font-extrabold uppercase tracking-[1px] text-itv-on-accent">
          Watch &amp; bid
        </Link>
      )}
    </li>
  );
}

/** Haggle TV shows: live now and coming up. Follow a seller to get an alert when they go live. */
export default function ShowsPage() {
  const { data, isLoading } = useSWR<{ live: Show[]; upcoming: Show[]; replays?: Replay[] }>("/api/shop/shows", swrFetcher, { refreshInterval: 30000 });
  return (
    <div className="mx-auto max-w-4xl px-6 py-8">
      <h1 className="font-display text-3xl">Live shows</h1>
      <p className="mt-1 text-sm text-itv-muted">
        Live auctions, flash sales and giveaways. Follow a seller to get an alert when they go live.{" "}
        <Link href="/events" className="font-medium text-itv-accent hover:underline">See launch nights and events</Link>
      </p>

      <h2 className="mt-8 text-[12px] font-extrabold uppercase tracking-[1px] text-itv-accent">Live now</h2>
      <ul className="mt-3 space-y-3">
        {(data?.live ?? []).map((s) => (
          <ShowRow key={s.id} s={s} />
        ))}
        {!isLoading && !data?.live?.length && <li className="text-sm text-itv-faint">Nobody&apos;s live right now.</li>}
      </ul>

      <h2 className="mt-10 text-[12px] font-extrabold uppercase tracking-[1px] text-itv-cyan">Coming up</h2>
      <ul className="mt-3 space-y-3">
        {(data?.upcoming ?? []).map((s) => (
          <ShowRow key={s.id} s={s} />
        ))}
        {!isLoading && !data?.upcoming?.length && <li className="text-sm text-itv-faint">No shows scheduled yet.</li>}
      </ul>

      {!!data?.replays?.length && (
        <>
          <h2 className="mt-10 text-[12px] font-extrabold uppercase tracking-[1px] text-itv-muted">Replays</h2>
          <ul className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
            {data.replays.map((r) => (
              <li key={r.id}>
                <Link href={`/watch/${r.video_id}`} className="block border border-itv-border bg-itv-surface hover:border-itv-cyan">
                  {r.thumbnail_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={r.thumbnail_url} alt="" className="aspect-video w-full object-cover" />
                  ) : (
                    <div className="aspect-video w-full bg-itv-surface2" />
                  )}
                  <p className="p-2 text-xs font-semibold">
                    {r.title ?? "Live show"} <span className="font-normal text-itv-muted">· {r.seller_name}</span>
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
