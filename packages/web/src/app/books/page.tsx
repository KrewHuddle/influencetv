"use client";
import { useState } from "react";
import useSWR from "swr";
import { swrFetcher } from "@/lib/api";
import { BookCard } from "@/components/shop/BookCard";
import type { Book } from "@/lib/books";

export default function BooksPage() {
  const [q, setQ] = useState("");
  const { data, error } = useSWR<{ books: Book[] }>(
    `/api/books${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ""}`,
    swrFetcher,
    { shouldRetryOnError: false }
  );
  const books = data?.books ?? [];
  const featured = books.filter((b) => b.featured);
  const rest = books.filter((b) => !b.featured);

  return (
    <div className="mx-auto max-w-6xl px-6 py-8">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[2px] text-itv-accent">Haggle TV</p>
          <h1 className="font-display text-3xl">Books</h1>
          <p className="mt-1 text-sm text-itv-muted">Signed copies, ebooks and more, straight from the authors you watch.</p>
        </div>
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search books or authors"
          aria-label="Search books or authors"
          className="w-full max-w-xs rounded-lg border border-itv-border bg-itv-surface px-3 py-2 text-sm"
        />
      </div>

      {error && <p className="text-sm text-itv-muted">Couldn&apos;t load books right now.</p>}
      {!error && !data && <p className="text-sm text-itv-muted">Loading…</p>}
      {data && books.length === 0 && <p className="text-sm text-itv-muted">No books yet{q ? " match that search" : ""}.</p>}

      {featured.length > 0 && (
        <section className="mb-10">
          <h2 className="mb-3 font-display text-lg">Featured authors</h2>
          <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 md:grid-cols-5">
            {featured.map((b) => <BookCard key={b.id} book={b} />)}
          </div>
        </section>
      )}
      {rest.length > 0 && (
        <section>
          {featured.length > 0 && <h2 className="mb-3 font-display text-lg">All books</h2>}
          <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 md:grid-cols-5">
            {rest.map((b) => <BookCard key={b.id} book={b} />)}
          </div>
        </section>
      )}
    </div>
  );
}
