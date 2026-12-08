"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import useSWR from "swr";
import { swrFetcher } from "@/lib/api";
import { useTVNav } from "@/components/tv/useTVNav";
import { Rows, Spot, Spotlight, TVChannel, channelSpot, tvSwr } from "@/components/tv/TVParts";

/** Live TV guide: every channel, in number order, with what is on now. */
export default function TVGuidePage() {
  const router = useRouter();
  const { data, isLoading } = useSWR<{ channels: TVChannel[] }>("/api/channels", swrFetcher, { ...tvSwr, refreshInterval: 60_000 });
  const channels = (data?.channels ?? []).filter((c) => c.mode !== "on_demand");

  const [spot, setSpot] = useState<Spot | null>(null);
  useEffect(() => {
    if (!spot && channels[0]) setSpot(channelSpot(channels[0]));
  }, [channels, spot]);

  const back = useCallback(() => router.push("/tv"), [router]);
  useTVNav({ onBack: back, ready: !isLoading });

  return (
    <div className="flex h-full flex-col">
      <Spotlight spot={spot} fallbackTitle={isLoading ? "Loading…" : "Live TV"} tall={false} />
      <Rows>
        <div className="px-[5vw] pt-[1.4vw]">
          <p className="itv-eyebrow text-[0.85vw]">Live TV · Free · No sign-up</p>
          <h2 className="mt-[0.2vw] font-display text-[2.1vw] font-bold leading-none">
            Always on. {channels.length} {channels.length === 1 ? "channel" : "channels"}.
          </h2>
        </div>
        <div className="mt-[0.8vw]">
          {channels.map((c, i) => (
            <section key={c.id} data-tv-section className="scroll-mt-[6vw] px-[5vw]">
              <div data-tv-row className="py-[0.45vw]">
                <Link
                  href={`/tv/live/${c.slug}`}
                  data-tv={i === 0 ? "start" : ""}
                  onFocus={() => setSpot(channelSpot(c))}
                  className="tv-flat flex items-center gap-[2vw] border-t border-itv-border bg-itv-bg px-[1.5vw] py-[1.1vw] focus:bg-itv-surface"
                >
                  <span className="w-[5vw] shrink-0 font-display text-[3.4vw] font-extrabold leading-none tabular-nums text-itv-faint">
                    {String(c.number ?? 0).padStart(2, "0")}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[1.6vw] font-bold">{c.current_show ?? c.name}</span>
                    <span className="mt-[0.2vw] block truncate text-[1.1vw] text-itv-muted">
                      {c.current_show ? c.name : `${c.genre ? `${c.genre} · ` : ""}Nothing scheduled right now`}
                    </span>
                  </span>
                  <span className={`itv-eyebrow flex shrink-0 items-center gap-[0.5vw] text-[0.95vw] ${c.current_show ? "text-itv-text" : ""}`}>
                    {c.current_show ? <span className="h-[0.55vw] w-[0.55vw] rounded-full bg-itv-live" /> : null}
                    {c.current_show ? "On now" : "Off air"}
                  </span>
                </Link>
              </div>
            </section>
          ))}
        </div>
        {!isLoading && channels.length === 0 ? <p className="mt-[2vw] px-[5vw] text-[1.5vw] text-itv-muted">No channels yet. Check back soon.</p> : null}
      </Rows>
    </div>
  );
}
