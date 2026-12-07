"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { Play, Radio } from "lucide-react";
import { formatDuration } from "@/lib/constants";

export interface BillboardItem {
  key: string;
  href: string;
  title: string;
  eyebrow: string;
  blurb?: string | null;
  image?: string | null;
  durationSeconds?: number | null;
  live?: boolean;
}

const ROTATE_MS = 8000;

/**
 * The featured slot at the top of the home page: one title at a time, full
 * width, with the artwork bleeding behind the header. Rotates on its own and
 * holds while the pointer or keyboard focus is on it.
 */
export function Billboard({ items }: { items: BillboardItem[] }) {
  const [index, setIndex] = useState(0);
  const [held, setHeld] = useState(false);
  const count = items.length;

  useEffect(() => {
    if (count < 2 || held) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t = setInterval(() => setIndex((i) => (i + 1) % count), ROTATE_MS);
    return () => clearInterval(t);
  }, [count, held]);

  const item = items[Math.min(index, count - 1)];
  if (!item) return null;

  return (
    <section
      aria-roledescription="carousel"
      aria-label="Featured"
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
      className="relative isolate flex min-h-[78vh] items-end overflow-hidden bg-itv-bg sm:min-h-[84vh]"
    >
      {items.map((it, i) => (
        <div
          key={it.key}
          aria-hidden={i !== index}
          className={`absolute inset-0 -z-10 transition-opacity duration-700 ${
            i === index ? "opacity-100" : "opacity-0"
          }`}
        >
          {it.image ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={it.image} alt="" className="h-full w-full object-cover object-top" />
          ) : (
            <div className="h-full w-full bg-[radial-gradient(120%_90%_at_75%_20%,#3a0b10_0%,#150507_45%,#0b0b0b_80%)]" />
          )}
        </div>
      ))}
      {/* legibility: darken the left for the copy and the bottom into the page */}
      <div className="absolute inset-0 -z-10 bg-gradient-to-r from-itv-bg via-itv-bg/70 to-transparent" />
      <div className="absolute inset-x-0 bottom-0 -z-10 h-2/5 bg-gradient-to-t from-itv-bg to-transparent" />

      <div className="mx-auto w-full max-w-[1600px] px-4 pb-14 pt-[calc(var(--topbar-h)+3rem)] sm:px-8 lg:px-12">
        <div key={item.key} className="max-w-2xl animate-rise">
          <p className="itv-eyebrow flex items-center gap-2">
            {item.live ? (
              <span className="inline-flex items-center gap-1.5 bg-itv-live px-2 py-1 text-[10px] tracking-[0.14em] text-white">
                <Radio size={11} /> Live
              </span>
            ) : null}
            {item.eyebrow}
          </p>
          <h1 className="mt-3 font-display text-[clamp(2.5rem,6vw,4.75rem)] font-bold leading-[0.95] text-itv-text">
            {item.title}
          </h1>
          {item.blurb ? (
            <p className="mt-4 line-clamp-3 max-w-xl text-[17px] leading-relaxed text-itv-muted">
              {item.blurb}
            </p>
          ) : null}
          <div className="mt-7 flex flex-wrap items-center gap-3">
            <Link
              href={item.href}
              className="inline-flex items-center gap-2 bg-itv-accent px-6 py-3 text-[15px] font-semibold text-itv-on-accent transition-colors hover:bg-itv-accent-strong"
            >
              <Play size={16} fill="currentColor" />
              {item.live ? "Watch live" : "Watch now"}
            </Link>
            {item.durationSeconds ? (
              <span className="font-mono text-[13px] tabular-nums text-itv-muted">
                {formatDuration(item.durationSeconds)}
              </span>
            ) : null}
          </div>
        </div>

        {count > 1 ? (
          <div className="mt-10 flex gap-2" role="tablist" aria-label="Featured titles">
            {items.map((it, i) => (
              <button
                key={it.key}
                role="tab"
                aria-selected={i === index}
                aria-label={it.title}
                onClick={() => setIndex(i)}
                className={`h-[3px] w-12 transition-colors ${
                  i === index ? "bg-itv-accent" : "bg-white/25 hover:bg-white/50"
                }`}
              />
            ))}
          </div>
        ) : null}
      </div>
    </section>
  );
}
