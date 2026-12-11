"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { CATEGORY, episodeHref, showHref, type ShowCard } from "@/lib/types";

/** The featured carousel at the top of Home: one show at a time, with page dots. */
export function Carousel({ shows }: { shows: ShowCard[] }) {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (shows.length < 2) return;
    const t = setInterval(() => setI((n) => (n + 1) % shows.length), 7000);
    return () => clearInterval(t);
  }, [shows.length]);
  if (!shows.length) return null;
  const s = shows[i];
  const img = s.banner_url ?? s.poster_url ?? s.image_url;
  return (
    <section className="relative px-4 pt-6 sm:px-8" aria-roledescription="carousel" aria-label="Featured shows">
      <div className="relative overflow-hidden rounded-lg bg-tt-raised">
        <div className="grid min-h-[420px] items-end sm:min-h-[460px] md:grid-cols-[1fr_300px] md:items-center">
          {img ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={img} alt="" className="absolute inset-0 h-full w-full object-cover opacity-35 blur-sm md:opacity-30" />
          ) : null}
          <div className="absolute inset-0 bg-gradient-to-t from-tt-bg via-[rgba(11,16,32,0.6)] to-transparent md:bg-gradient-to-r" />
          <div className="relative p-6 sm:p-10">
            <span
              className="inline-block rounded-sm border px-1.5 py-px text-[10px] font-bold uppercase tracking-wider"
              style={{ borderColor: CATEGORY[s.category].color, color: CATEGORY[s.category].color }}
            >
              {CATEGORY[s.category].name}
            </span>
            <h1 className="mt-3 max-w-xl font-display text-4xl font-extrabold leading-[1.05] sm:text-5xl">{s.title}</h1>
            {s.description ? <p className="mt-3 max-w-lg text-tt-ink/90 line-clamp-3">{s.description}</p> : null}
            <p className="mt-3 text-sm text-tt-muted">
              {s.episode_count} episodes · {s.free_episodes === null ? "all free" : `first ${s.free_episodes} free`}
              {s.tags.length ? ` · ${s.tags.slice(0, 3).join(", ")}` : ""}
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Link href={episodeHref(s.slug, 1)} className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-tt-amber px-6 font-bold text-tt-on-amber">
                ▶ Play now
              </Link>
              <Link href={showHref(s.slug)} className="inline-flex min-h-[44px] items-center rounded-full border border-tt-line bg-tt-raised px-6 font-bold">
                Episodes
              </Link>
            </div>
          </div>
          {img ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={s.poster_url ?? img} alt="" className="relative mx-10 hidden aspect-[2/3] w-[220px] rounded-md object-cover shadow-2xl md:block" />
          ) : null}
        </div>
      </div>
      {shows.length > 1 ? (
        <div className="mt-3 flex items-center justify-center gap-2">
          <button onClick={() => setI((i - 1 + shows.length) % shows.length)} className="px-2 text-tt-muted hover:text-tt-ink" aria-label="Previous">‹</button>
          {shows.map((x, n) => (
            <button
              key={x.id}
              onClick={() => setI(n)}
              aria-label={`Show ${n + 1} of ${shows.length}`}
              aria-current={n === i}
              className={`h-2 rounded-full transition-all ${n === i ? "w-6 bg-tt-amber" : "w-2 bg-tt-line"}`}
            />
          ))}
          <button onClick={() => setI((i + 1) % shows.length)} className="px-2 text-tt-muted hover:text-tt-ink" aria-label="Next">›</button>
        </div>
      ) : null}
    </section>
  );
}
