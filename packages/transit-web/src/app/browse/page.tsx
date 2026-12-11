import Link from "next/link";
import type { Metadata } from "next";
import { Poster, TagChip } from "@/components/ui";
import { get } from "@/lib/server";
import { CATEGORY, type Browse, type Category } from "@/lib/types";

export const revalidate = 60;
export const metadata: Metadata = { title: "Browse short shows" };

type Params = { category?: string; tag?: string; sort?: string; page?: string };

const href = (p: Params) => {
  const q = new URLSearchParams(Object.entries(p).filter(([, v]) => v) as Array<[string, string]>);
  return `/browse${q.size ? `?${q}` : ""}`;
};

export default async function BrowsePage({ searchParams }: { searchParams: Params }) {
  const { category, tag, sort } = searchParams;
  const page = Math.max(1, Number(searchParams.page) || 1);
  const qs = new URLSearchParams({ page: String(page), ...(category ? { category } : {}), ...(tag ? { tag } : {}), ...(sort === "new" ? { sort } : {}) });
  const [data, tags] = await Promise.all([
    get<Browse>(`/api/transit/browse?${qs}`),
    get<{ categories: Array<{ id: Category; name: string }>; tags: Array<{ tag: string; shows: number }> }>("/api/transit/tags", 300),
  ]);
  const heading = tag ?? (category && category in CATEGORY ? tags?.categories.find((c) => c.id === category)?.name : null) ?? "All shows";

  return (
    <div className="px-4 py-8 sm:px-8">
      <h1 className="font-display text-3xl font-extrabold">{heading}</h1>
      {data ? <p className="mt-1 text-sm text-tt-muted">{data.total} shows</p> : null}

      <div className="no-scrollbar mt-5 flex gap-2 overflow-x-auto pb-1">
        <Link
          href="/browse"
          className={`whitespace-nowrap rounded-full border px-3 py-1 text-xs font-medium ${!category && !tag ? "border-tt-amber bg-tt-amber text-tt-on-amber" : "border-tt-line text-tt-muted hover:text-tt-ink"}`}
        >
          All
        </Link>
        {(tags?.categories ?? []).map((c) => (
          <Link
            key={c.id}
            href={href({ category: c.id, sort })}
            className={`whitespace-nowrap rounded-full border px-3 py-1 text-xs font-semibold ${category === c.id ? "border-transparent text-tt-on-amber" : "hover:text-tt-ink"}`}
            style={category === c.id ? { background: CATEGORY[c.id].color } : { borderColor: CATEGORY[c.id].color, color: CATEGORY[c.id].color }}
          >
            {c.name}
          </Link>
        ))}
      </div>
      {tags?.tags.length ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {tags.tags.map((t) => (
            <TagChip key={t.tag} tag={t.tag} active={tag?.toLowerCase() === t.tag.toLowerCase()} />
          ))}
        </div>
      ) : null}

      <div className="mt-5 flex gap-4 text-sm font-semibold">
        <Link href={href({ category, tag })} className={sort !== "new" ? "text-tt-amber" : "text-tt-muted hover:text-tt-ink"}>Popular</Link>
        <Link href={href({ category, tag, sort: "new" })} className={sort === "new" ? "text-tt-amber" : "text-tt-muted hover:text-tt-ink"}>Newest</Link>
      </div>

      {!data?.shows.length ? (
        <p className="py-16 text-center text-tt-muted">No shows here yet.</p>
      ) : (
        <div className="mt-6 grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
          {data.shows.map((s) => (
            <Poster key={s.id} show={s} wide />
          ))}
        </div>
      )}

      {data && data.pages > 1 ? (
        <nav className="mt-10 flex items-center justify-center gap-2 text-sm" aria-label="Pages">
          {page > 1 ? <Link href={href({ category, tag, sort, page: String(page - 1) })} className="rounded-full border border-tt-line px-3 py-1.5">‹ Prev</Link> : null}
          <span className="px-3 text-tt-muted">{page} / {data.pages}</span>
          {page < data.pages ? <Link href={href({ category, tag, sort, page: String(page + 1) })} className="rounded-full border border-tt-line px-3 py-1.5">Next ›</Link> : null}
        </nav>
      ) : null}
    </div>
  );
}
