"use client";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import useSWR from "swr";
import { swrFetcher } from "@/lib/api";
import { useTVNav } from "@/components/tv/useTVNav";
import { LiveRow, Rows, Spot, Spotlight, TVChannel, TVVideo, VideoRow, tvSwr } from "@/components/tv/TVParts";

const KEYS = ["ABCDEFGHIJKLM".split(""), "NOPQRSTUVWXYZ".split(""), "1234567890".split("")];
const KEY = "tv-flat grid h-[3.5vw] place-items-center bg-itv-surface text-[1.5vw] font-semibold focus:bg-white focus:text-black";
const STORE = "tv-search:q";

/** Search with the remote: an on-screen keyboard, results underneath as you type. */
export default function TVSearchPage() {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [term, setTerm] = useState("");
  const [spot, setSpot] = useState<Spot | null>(null);

  // Keep the query when coming back from a video.
  useEffect(() => {
    // A show tile arrives with its title in the address; that wins over the kept query.
    const asked = new URLSearchParams(window.location.search).get("q");
    if (asked) { setQ(asked.toUpperCase().slice(0, 40)); return; }
    try { setQ(sessionStorage.getItem(STORE) ?? ""); } catch { /* storage off */ }
  }, []);
  useEffect(() => {
    try { sessionStorage.setItem(STORE, q); } catch { /* storage off */ }
    const t = setTimeout(() => setTerm(q.trim()), 350);
    return () => clearTimeout(t);
  }, [q]);

  const { data, isLoading } = useSWR<{ channels: TVChannel[]; items: TVVideo[] }>(
    term.length >= 2 ? `/api/browse/search?q=${encodeURIComponent(term)}` : null,
    swrFetcher,
    { ...tvSwr, keepPreviousData: true }
  );
  const channels = term.length >= 2 ? data?.channels ?? [] : [];
  const videos = term.length >= 2 ? data?.items ?? [] : [];

  const type = useCallback((ch: string) => setQ((v) => (v + ch).slice(0, 40)), []);
  // A connected keyboard types straight in.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (/^[a-z0-9]$/i.test(e.key)) type(e.key.toUpperCase());
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [type]);

  const back = useCallback(() => router.push("/tv"), [router]);
  useTVNav({ onBack: back, ready: true });

  const status =
    term.length < 2
      ? "Search shows, channels and people."
      : isLoading && !data
        ? "Searching…"
        : `${videos.length} ${videos.length === 1 ? "video" : "videos"} · ${channels.length} ${channels.length === 1 ? "channel" : "channels"}`;

  return (
    <div className="flex h-full flex-col">
      <Spotlight spot={spot} fallbackTitle="Search" tall={false} />
      <Rows>
        <section data-tv-section className="px-[5vw] pt-[1.2vw]">
          <div className="flex items-end justify-between gap-[2vw] border-b-[0.15vw] border-itv-border pb-[0.6vw]">
            <p className="min-h-[3vw] truncate font-display text-[2.6vw] font-bold leading-none" aria-live="polite">
              {q ? q : <span className="text-itv-faint">Type a title, channel or name</span>}
              <span aria-hidden className="ml-[0.2vw] inline-block h-[2.2vw] w-[0.18vw] translate-y-[0.2vw] bg-itv-accent" />
            </p>
            <p className="shrink-0 text-[1.1vw] text-itv-muted">{status}</p>
          </div>
          {KEYS.map((row, r) => (
            <div key={r} data-tv-row className="mt-[0.5vw] grid grid-cols-[repeat(13,minmax(0,1fr))] gap-[0.5vw]">
              {row.map((k, i) => (
                <button key={k} type="button" data-tv={r === 0 && i === 0 ? "start" : ""} onClick={() => type(k)} className={KEY}>
                  {k}
                </button>
              ))}
              {r === 2 ? (
                <>
                  <button type="button" data-tv="" onClick={() => type(" ")} className={`${KEY} text-[1.1vw]`}>Space</button>
                  <button type="button" data-tv="" onClick={() => setQ((v) => v.slice(0, -1))} className={`${KEY} text-[1.1vw]`}>Delete</button>
                  <button type="button" data-tv="" onClick={() => setQ("")} className={`${KEY} text-[1.1vw]`}>Clear</button>
                </>
              ) : null}
            </div>
          ))}
        </section>
        {channels.length > 0 ? <LiveRow eyebrow="Channels" title="Channels." channels={channels} onSpot={setSpot} /> : null}
        {videos.length > 0 ? <VideoRow eyebrow="On Demand" title="Videos." videos={videos} onSpot={setSpot} /> : null}
        {term.length >= 2 && data && channels.length === 0 && videos.length === 0 ? (
          <p className="mt-[2vw] px-[5vw] text-[1.5vw] text-itv-muted">Nothing matches “{term}”. Try a shorter word.</p>
        ) : null}
      </Rows>
    </div>
  );
}
