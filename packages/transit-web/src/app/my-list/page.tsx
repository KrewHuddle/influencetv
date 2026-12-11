"use client";
import Link from "next/link";
import { episodeHref, showHref } from "@/lib/types";
import { useLibrary, type Saved } from "@/store/library";

function Grid({ items, history, onRemove }: { items: Saved[]; history?: boolean; onRemove?: (slug: string) => void }) {
  return (
    <div className="mt-4 grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
      {items.map((s) => (
        <div key={s.slug}>
          <Link href={history && s.episode ? episodeHref(s.slug, s.episode) : showHref(s.slug)} className="group block">
            <div className="aspect-[2/3] overflow-hidden rounded-md bg-tt-raised">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {s.image ? <img src={s.image} alt="" className="h-full w-full object-cover" /> : null}
            </div>
            <p className="mt-2 line-clamp-2 text-sm font-semibold group-hover:text-tt-amber">{s.title}</p>
            {history && s.episode ? <p className="text-xs text-tt-muted">Episode {s.episode}{s.episodes ? ` of ${s.episodes}` : ""}</p> : null}
          </Link>
          {onRemove ? (
            <button onClick={() => onRemove(s.slug)} className="mt-1 text-xs text-tt-muted hover:text-tt-ink">Remove</button>
          ) : null}
        </div>
      ))}
    </div>
  );
}

/** My List and watch history (kept in this browser). */
export default function MyListPage() {
  const { list, history, toggle, removeHistory } = useLibrary();
  return (
    <div className="px-4 py-8 sm:px-8">
      <h1 className="font-display text-3xl font-extrabold">My List</h1>
      {list.length ? (
        <Grid items={list} onRemove={(slug) => toggle(list.find((x) => x.slug === slug)!)} />
      ) : (
        <p className="mt-3 text-tt-muted">Tap “+ My List” on any show to save it here.</p>
      )}
      <h2 className="mt-12 font-display text-2xl font-bold">History</h2>
      {history.length ? <Grid items={history} history onRemove={removeHistory} /> : <p className="mt-3 text-tt-muted">Shows you watch will show up here.</p>}
    </div>
  );
}
