"use client";
import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Search } from "lucide-react";
import useSWR from "swr";
import { swrFetcher } from "@/lib/api";
import { VideoGrid } from "@/components/video/VideoGrid";
import type { VideoSummary } from "@/components/video/VideoCard";

interface ChannelHit {
  id: string;
  name: string;
  slug: string;
  number?: number | null;
  genre?: string | null;
  thumbnail_url?: string | null;
}

function SearchResults() {
  const params = useSearchParams();
  const router = useRouter();
  const q = (params.get("q") ?? "").trim();
  const [draft, setDraft] = useState(q);
  useEffect(() => setDraft(q), [q]);

  // Results follow the typing, a beat behind; the address keeps the query so
  // a search can be shared or returned to.
  useEffect(() => {
    const next = draft.trim();
    if (next === q) return;
    const t = setTimeout(() => router.replace(next ? `/search?q=${encodeURIComponent(next)}` : "/search"), 300);
    return () => clearTimeout(t);
  }, [draft, q, router]);

  const ready = q.length >= 2;
  const { data, error, isLoading } = useSWR<{ channels: ChannelHit[]; items: VideoSummary[] }>(
    ready ? `/api/browse/search?q=${encodeURIComponent(q)}` : null,
    swrFetcher,
    { shouldRetryOnError: false, keepPreviousData: true }
  );
  const channels = ready ? data?.channels ?? [] : [];
  const items = ready ? data?.items ?? [] : [];
  const total = channels.length + items.length;

  return (
    <div className="mx-auto max-w-[1400px] px-4 py-8 sm:px-6">
      <p className="itv-eyebrow">Search</p>
      <form onSubmit={(e) => e.preventDefault()} role="search" className="relative mt-3 max-w-2xl">
        <Search size={20} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-itv-faint" />
        <input
          autoFocus
          type="search"
          enterKeyHint="search"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Find shows, channels, people"
          aria-label="Search"
          className="h-14 w-full border border-itv-border bg-itv-surface pl-12 pr-4 text-[17px] text-itv-text outline-none placeholder:text-itv-faint focus:border-itv-muted"
        />
      </form>

      <p className="mt-4 text-[13px] text-itv-muted" aria-live="polite">
        {!ready
          ? "Type at least two letters."
          : error
            ? "Search isn't answering right now. Try again in a moment."
            : isLoading && !data
              ? "Searching…"
              : total === 0
                ? `Nothing matches “${q}”. Try a shorter word or a channel name.`
                : `${total} result${total === 1 ? "" : "s"} for “${q}”`}
      </p>

      {channels.length > 0 ? (
        <section className="mt-8">
          <h2 className="font-display text-[26px] font-bold leading-none">Channels.</h2>
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {channels.map((c) => (
              <Link key={c.id} href={`/live/${c.slug}`} className="flex items-center gap-4 border border-itv-border bg-itv-surface p-4 transition-colors hover:border-itv-muted">
                <span className="font-display text-[34px] font-extrabold leading-none tabular-nums text-itv-faint">
                  {String(c.number ?? 0).padStart(2, "0")}
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-[16px] font-semibold">{c.name}</span>
                  <span className="block truncate text-[12px] text-itv-muted">{c.genre ?? "Channel"}</span>
                </span>
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      {items.length > 0 ? (
        <section className="mt-10">
          <h2 className="mb-4 font-display text-[26px] font-bold leading-none">Videos.</h2>
          <VideoGrid items={items} />
        </section>
      ) : null}
    </div>
  );
}

export default function SearchPage() {
  return (
    <Suspense fallback={<div className="px-6 py-8 text-sm text-itv-faint">Searching…</div>}>
      <SearchResults />
    </Suspense>
  );
}
