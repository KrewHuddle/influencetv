"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import useSWR from "swr";
import { swrFetcher } from "@/lib/api";

export interface ReadyVideo {
  id: string;
  title: string;
  duration_seconds?: number | null;
}

/** The most the API returns at once. */
const LIMIT = 100;

/**
 * Ready videos for a picker: the newest when nothing is typed, else a search of
 * the whole library. `keep` is what is already picked; those stay in the list
 * whatever is typed next, so a search never loses a choice.
 */
export function useReadyVideos(keep: string[]) {
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 300);
    return () => clearTimeout(t);
  }, [text]);

  const { data, error, isLoading } = useSWR<{ items: ReadyVideo[] }>(
    `/api/browse?sort=new&limit=${LIMIT}${q ? `&q=${encodeURIComponent(q)}` : ""}`,
    swrFetcher,
    { shouldRetryOnError: false, keepPreviousData: true }
  );

  const found = useMemo(() => {
    const items = data?.items ?? [];
    const words = q.toLowerCase().split(/[\s|]+/).filter(Boolean);
    if (!words.length) return items;
    // Title matches first; the search also looks in descriptions.
    const inTitle = (v: ReadyVideo) => words.every((w) => (v.title ?? "").toLowerCase().includes(w));
    return [...items.filter(inTitle), ...items.filter((v) => !inTitle(v))];
  }, [data, q]);

  const seen = useRef(new Map<string, ReadyVideo>());
  for (const v of found) seen.current.set(v.id, v);

  const foundIds = new Set(found.map((v) => v.id));
  const kept = keep
    .filter((id) => !foundIds.has(id))
    .map((id) => seen.current.get(id))
    .filter((v): v is ReadyVideo => Boolean(v));

  const searching = isLoading || text.trim() !== q;
  const note = searching
    ? "Searching\u2026"
    : error
      ? "Couldn\u2019t load videos. Try again in a moment."
      : found.length >= LIMIT
        ? q
          ? `Showing ${LIMIT} matches. Type more of the title to narrow it down.`
          : `Showing the newest ${LIMIT}. Search to find older ones.`
        : q
          ? found.length
            ? `${found.length} match${found.length === 1 ? "" : "es"}`
            : "No ready videos match that."
          : "";

  return { text, setText, videos: [...kept, ...found], note };
}

export function VideoSearch({
  value,
  onChange,
  note,
}: {
  value: string;
  onChange: (v: string) => void;
  note: string;
}) {
  return (
    <div>
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        // Enter would submit the form this sits in.
        onKeyDown={(e) => {
          if (e.key === "Enter") e.preventDefault();
        }}
        maxLength={80}
        placeholder="Search all ready videos"
        aria-label="Search all ready videos"
        className="w-full border border-itv-border bg-itv-surface2 px-3 py-2 text-sm outline-none focus:ring-1 focus:ring-itv-accent"
      />
      <p role="status" className="mt-1 min-h-4 text-[11px] text-itv-muted">
        {note}
      </p>
    </div>
  );
}
