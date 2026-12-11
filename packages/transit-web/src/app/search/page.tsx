import type { Metadata } from "next";
import { Poster } from "@/components/ui";
import { get } from "@/lib/server";
import type { ShowCard } from "@/lib/types";

export const metadata: Metadata = { title: "Search" };

export default async function SearchPage({ searchParams }: { searchParams: { q?: string } }) {
  const q = (searchParams.q ?? "").trim();
  const data = await get<{ shows: ShowCard[]; trending: ShowCard[] }>(`/api/transit/search?q=${encodeURIComponent(q)}`, 30);
  return (
    <div className="px-4 py-8 sm:px-8">
      <form action="/search" className="max-w-xl">
        <input
          name="q"
          defaultValue={q}
          autoFocus
          placeholder="Search shows, like “marriage” or “business”"
          aria-label="Search shows"
          className="w-full rounded-full border border-tt-line bg-tt-raised px-5 py-3 placeholder:text-tt-muted"
        />
      </form>
      {q ? (
        <>
          <h1 className="mt-8 font-display text-2xl font-bold">Results for “{q}”</h1>
          {data?.shows.length ? (
            <div className="mt-5 grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
              {data.shows.map((s) => <Poster key={s.id} show={s} wide />)}
            </div>
          ) : (
            <p className="mt-4 text-tt-muted">Nothing matched. Try a shorter word.</p>
          )}
        </>
      ) : (
        <>
          <h1 className="mt-8 font-display text-2xl font-bold">Most trending</h1>
          <ol className="mt-4 max-w-xl divide-y divide-tt-line">
            {(data?.trending ?? []).map((s, n) => (
              <li key={s.id}>
                <a href={`/drama/${s.slug}`} className="flex items-center gap-4 py-3 hover:text-tt-amber">
                  <span className={`w-6 font-display text-xl font-extrabold ${n < 3 ? "text-tt-amber" : "text-tt-muted"}`}>{n + 1}</span>
                  <span className="flex-1 font-semibold">{s.title}</span>
                  <span className="text-xs text-tt-muted">{s.episode_count} episodes</span>
                </a>
              </li>
            ))}
          </ol>
        </>
      )}
    </div>
  );
}
