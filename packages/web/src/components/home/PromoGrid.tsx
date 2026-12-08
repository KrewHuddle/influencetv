"use client";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";

export interface Promo {
  key: string;
  /** Clean artwork: nothing is printed over it. */
  image: string;
  href: string;
  title: string;
  /** Small line after the title: the host, or the channel a video is on. */
  note?: string;
}

const SLOTS = 4;
const EVERY_MS = 7000;

/**
 * What the network is promoting, as artwork that links somewhere.
 *
 * Four tiles show at a time. When there are more than four promos, one tile
 * changes every few seconds, so over a visit every show and channel gets a
 * turn and each visit starts at a different point in the list.
 */
export function PromoGrid({ promos }: { promos: Promo[] }) {
  const pool = useMemo(() => promos.filter((p) => p.image), [promos]);
  const poolKey = pool.map((p) => p.key).join("|");
  // Which promo each tile shows, and which promo is next in line.
  const [state, setState] = useState<{ shown: number[]; next: number; turn: number }>({ shown: [0, 1, 2, 3], next: 4, turn: 0 });

  useEffect(() => {
    const n = pool.length;
    if (n === 0) return;
    // Start somewhere different each visit (after the first paint, so the
    // server's page and the browser's agree).
    const start = n > SLOTS ? Math.floor(Math.random() * n) : 0;
    setState({ shown: Array.from({ length: Math.min(SLOTS, n) }, (_, i) => (start + i) % n), next: (start + SLOTS) % n, turn: 0 });
    if (n <= SLOTS) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const t = setInterval(() => {
      if (document.hidden) return;
      setState((s) => {
        const shown = [...s.shown];
        shown[s.turn % shown.length] = s.next;
        return { shown, next: (s.next + 1) % n, turn: s.turn + 1 };
      });
    }, EVERY_MS);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [poolKey]);

  if (pool.length === 0) return null;
  const tiles = state.shown.map((i) => pool[i % pool.length]).filter(Boolean).slice(0, Math.min(SLOTS, pool.length));

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {tiles.map((p, slot) => (
        <Link key={slot} href={p.href} className="group block" aria-label={p.note ? `${p.title}: ${p.note}` : p.title}>
          <div className="relative aspect-video overflow-hidden bg-itv-surface2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              key={p.key}
              src={p.image}
              alt=""
              loading="lazy"
              className="h-full w-full animate-[itv-fade_600ms_ease-out] object-cover transition-transform duration-500 group-hover:scale-[1.03]"
            />
          </div>
          <div className="flex items-baseline justify-between gap-3 pt-3">
            <p className="min-w-0 truncate text-[14px] text-itv-muted">
              <span className="font-bold text-itv-text">{p.title}</span>
              {p.note ? ` · ${p.note}` : ""}
            </p>
            <span className="shrink-0 text-[14px] font-bold text-itv-cyan group-hover:text-itv-accent">Watch ↗</span>
          </div>
        </Link>
      ))}
    </div>
  );
}
