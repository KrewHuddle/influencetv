"use client";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ChevronDown, ChevronUp, Share2, Volume2 } from "lucide-react";
import { apiGet } from "@/lib/api";
import { VideoPlayer } from "@/components/video/VideoPlayer";
import { YouTubePlayer } from "@/components/video/YouTubePlayer";
import { useToast } from "@/components/ui/Toast";
import { Spinner } from "@/components/ui/Spinner";

interface Item {
  id: string;
  title: string | null;
  description: string | null;
  hls_url: string | null;
  youtube_video_id: string | null;
  thumbnail_url: string | null;
  duration_seconds: number | null;
  is_vertical: boolean | null;
  show_title: string | null;
  show_slug: string | null;
  season_number: number | null;
  episode_number: number | null;
  from_channel_name: string | null;
  from_channel_slug: string | null;
}
interface Feed {
  channel: { name: string; slug: string; description: string | null };
  items: Item[];
  nextOffset: number | null;
}

const SLUG = "transit-tv";
const epLabel = (i: Item) => [i.season_number ? `S${i.season_number}` : null, i.episode_number ? `E${i.episode_number}` : null].filter(Boolean).join(" ");

// Transit TV: short-form and micro dramas, one after another, swiped like a
// phone feed. Only the video on screen loads a player; the rest show their
// picture until you reach them.
function TransitFeed() {
  const { toast } = useToast();
  const start = useSearchParams().get("v");
  const [items, setItems] = useState<Item[] | null>(null);
  const [channel, setChannel] = useState<Feed["channel"] | null>(null);
  const [next, setNext] = useState<number | null>(0);
  const [active, setActive] = useState(0);
  const [failed, setFailed] = useState(false);
  const loading = useRef(false);
  const box = useRef<HTMLDivElement>(null);
  const cards = useRef<(HTMLElement | null)[]>([]);

  const loadMore = useCallback(async () => {
    if (loading.current || next === null) return;
    loading.current = true;
    try {
      const f = await apiGet<Feed>(`/api/channels/slug/${SLUG}/feed?offset=${next}&limit=12`);
      setChannel(f.channel);
      setItems((cur) => {
        const seen = new Set((cur ?? []).map((i) => i.id));
        return [...(cur ?? []), ...f.items.filter((i) => !seen.has(i.id))];
      });
      setNext(f.nextOffset);
    } catch {
      setFailed(true);
      setItems((cur) => cur ?? []);
    }
    loading.current = false;
  }, [next]);

  // First page; a shared link (?v=) opens on that video.
  useEffect(() => {
    void (async () => {
      if (start) {
        try {
          const { video } = await apiGet<{ video: Item & { episode?: { showTitle: string; showSlug: string; seasonNumber: number | null; episodeNumber: number | null } | null } }>(`/api/videos/${start}`);
          setItems([{
            ...video,
            show_title: video.episode?.showTitle ?? null,
            show_slug: video.episode?.showSlug ?? null,
            season_number: video.episode?.seasonNumber ?? null,
            episode_number: video.episode?.episodeNumber ?? null,
            from_channel_name: null,
            from_channel_slug: null,
          }]);
        } catch {
          // not found: just start the feed
        }
      }
      await loadMore();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The card mostly on screen is the one playing.
  useEffect(() => {
    if (!items?.length) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) setActive(Number((e.target as HTMLElement).dataset.i));
        }
      },
      { root: box.current, threshold: 0.6 }
    );
    cards.current.forEach((c) => c && io.observe(c));
    return () => io.disconnect();
  }, [items?.length]);

  // Keep a few ahead loaded.
  useEffect(() => {
    if (items && active >= items.length - 4) void loadMore();
  }, [active, items, loadMore]);

  const goTo = useCallback((i: number) => {
    cards.current[i]?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  // Arrow keys on a computer.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowDown" || e.key === "j") goTo(active + 1);
      if (e.key === "ArrowUp" || e.key === "k") goTo(active - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, goTo]);

  const share = async (i: Item) => {
    const url = `${window.location.origin}/transit?v=${i.id}`;
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title: i.title ?? "Transit TV", url });
      } catch {
        // dismissed
      }
      return;
    }
    await navigator.clipboard.writeText(url);
    toast({ title: "Link copied" });
  };

  if (!items) {
    return <div className="grid h-[calc(100dvh-var(--topbar-h)-3.5rem)] place-items-center bg-black lg:h-[calc(100dvh-var(--topbar-h))]"><Spinner /></div>;
  }
  if (!items.length) {
    return (
      <div className="grid h-[calc(100dvh-var(--topbar-h)-3.5rem)] place-items-center bg-black px-6 text-center lg:h-[calc(100dvh-var(--topbar-h))]">
        <div>
          <h1 className="font-display text-[30px] font-extrabold">Transit TV</h1>
          <p className="mt-2 text-[14px] text-itv-muted">
            {failed ? "The feed isn’t loading right now. Try again in a moment." : "Micro dramas and short stories are on their way. Check back soon."}
          </p>
          <Link href="/browse" className="mt-4 inline-block text-[14px] text-itv-accent">Browse On Demand</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="relative bg-black">
      <div
        ref={box}
        className="h-[calc(100dvh-var(--topbar-h)-3.5rem)] snap-y snap-mandatory overflow-y-scroll [scrollbar-width:none] lg:h-[calc(100dvh-var(--topbar-h))] [&::-webkit-scrollbar]:hidden"
        aria-label={channel?.name ?? "Transit TV"}
      >
        {items.map((it, i) => (
          <section
            key={it.id}
            ref={(el) => {
              cards.current[i] = el;
            }}
            data-i={i}
            className="relative flex h-full snap-start snap-always items-center justify-center"
            // Tap the video to pause or play (buttons and links keep their own job).
            onClick={(e) => {
              if ((e.target as HTMLElement).closest("button, a")) return;
              const v = e.currentTarget.querySelector("video");
              if (v) void (v.paused ? v.play() : v.pause());
            }}
          >
            {/* the frame: phone-shaped on a computer, the whole screen on a phone */}
            <div className="relative h-full w-full overflow-hidden bg-black lg:aspect-[9/16] lg:w-auto">
              {/* blurred picture behind, so wide videos don't sit on black bars */}
              {it.thumbnail_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={it.thumbnail_url} alt="" aria-hidden className="absolute inset-0 h-full w-full scale-110 object-cover opacity-40 blur-2xl" />
              ) : null}
              {i === active ? (
                it.youtube_video_id ? (
                  <div className="absolute inset-0 flex items-center">
                    <YouTubePlayer youtubeVideoId={it.youtube_video_id} title={it.title ?? ""} autoPlay />
                  </div>
                ) : it.hls_url ? (
                  <VideoPlayer key={it.id} hlsUrl={it.hls_url} posterUrl={it.thumbnail_url ?? undefined} fill contain autoPlay controls={false} keepSound onEnded={() => goTo(i + 1)} />
                ) : null
              ) : it.thumbnail_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={it.thumbnail_url} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-contain" />
              ) : null}

              {/* who and what, over the bottom of the video */}
              <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/50 to-transparent px-4 pb-16 pt-24 lg:pb-14">
                <div className="pointer-events-auto max-w-[85%]">
                  {it.show_title && it.show_slug ? (
                    <Link href={`/shows/${it.show_slug}`} className="text-[13px] font-bold text-itv-accent">
                      {it.show_title}{epLabel(it) ? ` · ${epLabel(it)}` : ""}
                    </Link>
                  ) : null}
                  <p className="mt-0.5 text-[16px] font-bold leading-snug">{it.title ?? "Untitled"}</p>
                  {it.description ? <p className="mt-1 line-clamp-2 text-[12px] text-white/75">{it.description}</p> : null}
                  {it.from_channel_name ? <p className="mt-1 text-[11px] text-white/60">From {it.from_channel_name}</p> : null}
                </div>
              </div>

              <div className="absolute bottom-20 right-3 flex flex-col items-center gap-4 lg:bottom-16">
                <button onClick={() => void share(it)} aria-label="Share" className="grid h-11 w-11 place-items-center rounded-full bg-black/50 backdrop-blur">
                  <Share2 size={18} />
                </button>
              </div>
            </div>
          </section>
        ))}
        {next !== null ? (
          <div className="grid h-24 place-items-center"><Spinner /></div>
        ) : (
          <div className="grid h-40 snap-start place-items-center px-6 text-center text-[13px] text-itv-muted">
            You&rsquo;re all caught up. <Link href="/browse" className="text-itv-accent">Browse On Demand</Link>
          </div>
        )}
      </div>

      {/* channel name, top left */}
      <div className="pointer-events-none absolute left-4 top-3 flex items-center gap-2">
        <span className="font-display text-[15px] font-extrabold tracking-wide">TRANSIT TV</span>
        <span className="hidden items-center gap-1 text-[11px] text-white/60 sm:flex"><Volume2 size={12} /> tap to pause · swipe for the next</span>
      </div>

      {/* up and down, on a computer */}
      <div className="absolute right-6 top-1/2 hidden -translate-y-1/2 flex-col gap-2 lg:flex">
        <button onClick={() => goTo(active - 1)} disabled={active === 0} aria-label="Previous" className="grid h-11 w-11 place-items-center rounded-full border border-itv-border bg-itv-surface disabled:opacity-30">
          <ChevronUp size={20} />
        </button>
        <button onClick={() => goTo(active + 1)} disabled={active >= items.length - 1} aria-label="Next" className="grid h-11 w-11 place-items-center rounded-full border border-itv-border bg-itv-surface disabled:opacity-30">
          <ChevronDown size={20} />
        </button>
      </div>
    </div>
  );
}

export default function TransitPage() {
  return (
    <Suspense fallback={<div className="grid h-[60vh] place-items-center"><Spinner /></div>}>
      <TransitFeed />
    </Suspense>
  );
}
