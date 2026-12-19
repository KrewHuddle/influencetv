"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import useSWR from "swr";
import { api, apiPost, swrFetcher } from "@/lib/api";
import { useAuth } from "@/hooks/useAuth";
import { FollowSellerButton } from "@/components/shop/FollowSellerButton";

interface Item {
  id: string;
  title: string;
  starting_bid_cents: number;
  status: string;
  final_price_cents: number | null;
  thumbnail_url: string | null;
  prebids: number;
  my_prebid: number | null;
}
interface ShowDetail {
  show: {
    id: string;
    title: string | null;
    description: string | null;
    starts_at: string | null;
    status: string;
    seller_id: string;
    seller_name: string;
    channel_slug: string | null;
    replay_video_id: string | null;
  };
  items: Item[];
}

const money = (c: number) => `$${(c / 100).toFixed(2)}`;

/** One show: what's being auctioned, with pre-bids before it starts. */
export default function ShowPage({ params }: { params: { showId: string } }) {
  const { user } = useAuth();
  const router = useRouter();
  const { data, mutate } = useSWR<ShowDetail>(`/api/shop/shows/${params.showId}`, swrFetcher);
  const [val, setVal] = useState<Record<string, string>>({});
  const [note, setNote] = useState<Record<string, string>>({});

  const prebid = async (it: Item) => {
    if (!user) {
      router.push(`/login?returnTo=${encodeURIComponent(window.location.pathname)}`);
      return;
    }
    try {
      await apiPost(`/api/haggle/auctions/${it.id}/prebid`, { maxCents: Math.round(Number(val[it.id]) * 100) });
      setNote({ ...note, [it.id]: "Pre-bid saved. We'll bid for you when it goes live." });
      void mutate();
    } catch (e) {
      const err = e as { response?: { status?: number; data?: { error?: { message?: string } } } };
      const back = encodeURIComponent(window.location.pathname);
      if (err.response?.status === 402) router.push(`/account/payment?returnTo=${back}`);
      else if (err.response?.status === 428) router.push(`/account/payment?returnTo=${back}#shipping`);
      else setNote({ ...note, [it.id]: err.response?.data?.error?.message ?? "Couldn't save it." });
    }
  };

  const s = data?.show;
  if (!s) return <div className="px-6 py-10 text-sm text-itv-muted">Loading…</div>;
  return (
    <div className="mx-auto max-w-3xl px-6 py-8">
      <Link href="/shop/shows" className="text-xs text-itv-muted hover:underline">
        ← All shows
      </Link>
      <p className={`mt-4 text-[11px] font-extrabold uppercase tracking-[1px] ${s.status === "live" ? "text-itv-accent" : "text-itv-cyan"}`}>
        {s.status === "live" ? "● Live now" : s.status === "ended" ? "Ended" : s.starts_at ? new Date(s.starts_at).toLocaleString() : "Coming soon"}
      </p>
      <h1 className="mt-1 font-display text-3xl">{s.title ?? `${s.seller_name}'s show`}</h1>
      <div className="mt-2 flex flex-wrap items-center gap-3 text-sm text-itv-muted">
        <Link href={`/shop/${s.seller_id}`} className="hover:underline">
          {s.seller_name}
        </Link>
        <FollowSellerButton sellerId={s.seller_id} />
        {s.status === "live" && s.channel_slug && (
          <Link href={`/live/${s.channel_slug}`} className="bg-itv-accent px-3 py-1.5 text-[11px] font-extrabold uppercase text-itv-on-accent">
            Watch &amp; bid
          </Link>
        )}
        {s.replay_video_id && (
          <Link href={`/watch/${s.replay_video_id}`} className="border border-itv-border px-3 py-1.5 text-[11px] font-extrabold uppercase">
            Watch replay
          </Link>
        )}
      </div>
      {s.description && <p className="mt-3 text-sm">{s.description}</p>}

      <h2 className="mt-8 text-[12px] font-extrabold uppercase tracking-[1px] text-itv-muted">Up for auction</h2>
      <ul className="mt-3 space-y-2">
        {data.items.map((it) => (
          <li key={it.id} className="flex flex-wrap items-center gap-3 border border-itv-border bg-itv-surface p-3">
            {it.thumbnail_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={it.thumbnail_url} alt="" className="h-14 w-14 object-cover" />
            ) : null}
            <div className="min-w-[10rem] flex-1">
              <p className="text-sm font-semibold">{it.title}</p>
              <p className="text-xs text-itv-muted">
                {it.status === "sold" && it.final_price_cents
                  ? `Sold for ${money(it.final_price_cents)}`
                  : `Starts at ${money(it.starting_bid_cents)}`}
                {it.prebids ? ` · ${it.prebids} pre-bid${it.prebids === 1 ? "" : "s"}` : ""}
                {it.my_prebid ? ` · your max ${money(it.my_prebid)}` : ""}
              </p>
              {note[it.id] && <p className="text-xs text-itv-cyan">{note[it.id]}</p>}
            </div>
            {it.status === "scheduled" && (
              <div className="flex items-center gap-2">
                <span className="text-xs text-itv-muted">Max $</span>
                <input
                  aria-label={`Your max for ${it.title}`}
                  inputMode="decimal"
                  value={val[it.id] ?? ""}
                  placeholder={(it.starting_bid_cents / 100).toFixed(2)}
                  onChange={(e) => setVal({ ...val, [it.id]: e.target.value })}
                  className="w-20 rounded border border-itv-border bg-itv-bg px-2 py-1 text-sm"
                />
                <button
                  type="button"
                  onClick={() => void prebid(it)}
                  className="bg-itv-cyan px-3 py-1.5 text-[11px] font-extrabold uppercase text-black"
                >
                  {it.my_prebid ? "Change pre-bid" : "Pre-bid"}
                </button>
                {it.my_prebid && (
                  <button
                    type="button"
                    className="text-xs text-itv-muted underline"
                    onClick={async () => {
                      await api.delete(`/api/haggle/auctions/${it.id}/prebid`).catch(() => undefined);
                      void mutate();
                    }}
                  >
                    Remove
                  </button>
                )}
              </div>
            )}
          </li>
        ))}
        {!data.items.length && <li className="text-sm text-itv-faint">The seller hasn&apos;t lined up items yet.</li>}
      </ul>
      <p className="mt-4 text-[11px] text-itv-faint">
        A pre-bid is the most you&apos;ll pay. When the auction starts we bid for you, only as high as needed to lead. Winning charges your saved card plus shipping.
      </p>
    </div>
  );
}
