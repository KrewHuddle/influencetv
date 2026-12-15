"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { CATEGORY, episodeHref, showHref, type Category, type Episode } from "@/lib/types";
import { Player } from "@/components/Player";

// A new shuffle on each visit; the same one while scrolling.
const FEED_SEED = Math.random().toString(36).slice(2, 12);

type Item = Episode & { show_slug: string; show_title: string; category: Category };

/** For You: each show's opening episode and the free ones, one per screen. */
export default function ForYou() {
  const [items, setItems] = useState<Item[]>([]);
  const [active, setActive] = useState(0);
  const next = useRef<number | null>(0);
  const busy = useRef(false);
  const box = useRef<HTMLDivElement>(null);

  const more = useCallback(async () => {
    if (busy.current || next.current === null) return;
    busy.current = true;
    try {
      const d = await api.get<{ items: Item[]; nextOffset: number | null }>(`/api/transit/feed?offset=${next.current}&limit=10&seed=${FEED_SEED}`);
      next.current = d.nextOffset;
      setItems((p) => [...p, ...d.items.filter((i) => i.hls_url && !p.some((x) => x.id === i.id))]);
    } finally {
      busy.current = false;
    }
  }, []);

  useEffect(() => {
    void more();
  }, [more]);

  const onScroll = () => {
    const el = box.current;
    if (!el) return;
    const i = Math.round(el.scrollTop / el.clientHeight);
    if (i !== active) setActive(i);
    if (i >= items.length - 3) void more();
  };

  return (
    <div ref={box} onScroll={onScroll} className="no-scrollbar h-[calc(100vh-4rem)] snap-y snap-mandatory overflow-y-auto">
      {items.map((it, i) => (
        <section key={it.id} className="flex h-full snap-start items-center justify-center gap-8 px-4 py-4">
          <div className="relative aspect-[9/16] h-full max-h-full overflow-hidden rounded-lg bg-black">
            {Math.abs(i - active) <= 0 && it.hls_url ? (
              <Player src={it.hls_url} poster={it.thumbnail_url} onEnded={() => box.current?.scrollTo({ top: (i + 1) * box.current.clientHeight, behavior: "smooth" })} />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              it.thumbnail_url ? <img src={it.thumbnail_url} alt="" className="h-full w-full object-cover" /> : null
            )}
          </div>
          <div className="hidden w-72 md:block">
            <span className="inline-block rounded-sm border px-1.5 py-px text-[10px] font-bold uppercase tracking-wider" style={{ borderColor: CATEGORY[it.category].color, color: CATEGORY[it.category].color }}>
              {CATEGORY[it.category].name}
            </span>
            <h2 className="mt-2 font-display text-2xl font-extrabold">{it.show_title}</h2>
            <p className="mt-1 text-sm text-tt-muted">Episode {it.episode_index}{it.title ? ` · ${it.title}` : ""}</p>
            <div className="mt-5 flex flex-col gap-3">
              <Link href={episodeHref(it.show_slug, it.episode_index + 1)} className="inline-flex min-h-[44px] items-center justify-center rounded-full bg-tt-amber px-6 font-bold text-tt-on-amber">
                Watch the next episode
              </Link>
              <Link href={showHref(it.show_slug)} className="inline-flex min-h-[44px] items-center justify-center rounded-full border border-tt-line bg-tt-raised px-6 font-bold">
                All episodes
              </Link>
            </div>
          </div>
        </section>
      ))}
      {!items.length ? <p className="py-24 text-center text-tt-muted">Loading…</p> : null}
    </div>
  );
}
