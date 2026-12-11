import Link from "next/link";
import type { ReactNode } from "react";
import { CATEGORY, showHref, type Category, type ShowCard } from "@/lib/types";

export function Coin({ size = 16 }: { size?: number }) {
  return (
    <span
      aria-hidden
      className="inline-grid shrink-0 place-items-center rounded-full bg-tt-amber font-display font-extrabold text-tt-on-amber"
      style={{ width: size, height: size, fontSize: size * 0.62, lineHeight: 1 }}
    >
      T
    </span>
  );
}

export function CategoryTag({ category }: { category: Category }) {
  const c = CATEGORY[category];
  return (
    <Link
      href={`/browse?category=${category}`}
      className="inline-block rounded-sm border px-1.5 py-px text-[10px] font-bold uppercase tracking-wider"
      style={{ borderColor: c.color, color: c.color }}
    >
      {c.name}
    </Link>
  );
}

export function TagChip({ tag, active }: { tag: string; active?: boolean }) {
  return (
    <Link
      href={`/browse?tag=${encodeURIComponent(tag)}`}
      className={`inline-block whitespace-nowrap rounded-full border px-3 py-1 text-xs font-medium ${
        active ? "border-tt-amber bg-tt-amber text-tt-on-amber" : "border-tt-line text-tt-muted hover:border-tt-muted hover:text-tt-ink"
      }`}
    >
      {tag}
    </Link>
  );
}

/** A show poster card: poster, episode count, title, tags. */
export function Poster({ show, wide }: { show: ShowCard; wide?: boolean }) {
  return (
    <Link href={showHref(show.slug)} className={`group block ${wide ? "w-full" : "w-[140px] shrink-0 sm:w-[168px]"}`}>
      <div className="relative aspect-[2/3] overflow-hidden rounded-md bg-tt-raised">
        {show.image_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={show.poster_url ?? show.image_url} alt="" loading="lazy" className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.04]" />
        ) : (
          <div className="grid h-full place-items-center font-display text-4xl font-extrabold text-tt-amber">{show.title.charAt(0)}</div>
        )}
        <span className="absolute bottom-2 left-2 rounded-sm bg-[rgba(11,16,32,0.8)] px-1.5 py-0.5 text-[11px] font-semibold">
          {show.episode_count} episodes
        </span>
        {show.free_episodes === null ? (
          <span className="absolute right-2 top-2 rounded-sm bg-tt-teal px-1.5 py-0.5 text-[10px] font-bold uppercase text-tt-on-amber">Free</span>
        ) : null}
      </div>
      <p className="mt-2 line-clamp-2 text-sm font-semibold leading-snug group-hover:text-tt-amber">{show.title}</p>
      <p className="mt-0.5 truncate text-xs text-tt-muted">{[CATEGORY[show.category].name, ...show.tags.slice(0, 2)].join(" · ")}</p>
    </Link>
  );
}

/** A row of posters with a "More" link, like the category leaders' home rows. */
export function Row({ title, shows, more }: { title: string; shows: ShowCard[]; more?: string }) {
  if (!shows.length) return null;
  return (
    <section className="mt-10">
      <div className="mb-3 flex items-end justify-between px-4 sm:px-8">
        <h2 className="font-display text-xl font-bold sm:text-2xl">{title}</h2>
        {more ? (
          <Link href={more} className="text-sm font-semibold text-tt-amber hover:underline">
            More ›
          </Link>
        ) : null}
      </div>
      <div className="no-scrollbar flex gap-3 overflow-x-auto px-4 pb-2 sm:gap-4 sm:px-8">
        {shows.map((s) => (
          <Poster key={s.id} show={s} />
        ))}
      </div>
    </section>
  );
}

export function Button({ children, href, onClick, kind = "primary", disabled, className = "" }: {
  children: ReactNode;
  href?: string;
  onClick?: () => void;
  kind?: "primary" | "quiet";
  disabled?: boolean;
  className?: string;
}) {
  const cls = `inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full px-6 text-[15px] font-bold transition ${
    kind === "primary" ? "bg-tt-amber text-tt-on-amber hover:brightness-105" : "border border-tt-line bg-tt-raised text-tt-ink hover:border-tt-muted"
  } ${disabled ? "pointer-events-none opacity-50" : ""} ${className}`;
  if (href) return <Link href={href} className={cls}>{children}</Link>;
  return (
    <button type="button" onClick={onClick} disabled={disabled} className={cls}>
      {children}
    </button>
  );
}
