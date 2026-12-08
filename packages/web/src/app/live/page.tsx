"use client";
import { useState } from "react";
import Link from "next/link";
import useSWR from "swr";
import { swrFetcher } from "@/lib/api";
import { ChannelGuide, type GuideChannel } from "@/components/channel/ChannelGuide";
import { Button } from "@/components/ui/Button";
import { Skeleton } from "@/components/ui/Spinner";
import { PillFilter } from "@/components/ui/PillFilter";

export default function LiveTVPage() {
  const [filter, setFilter] = useState("all");
  const { data, error, isLoading, mutate } = useSWR<{ channels: GuideChannel[] }>(
    "/api/channels/guide",
    swrFetcher,
    { shouldRetryOnError: false }
  );

  const all = data?.channels ?? [];
  const now = Date.now();
  const isLiveNow = (c: GuideChannel) =>
    c.items?.some(
      (it) =>
        new Date(it.start_time).getTime() <= now &&
        new Date(it.end_time).getTime() > now
    );
  const channels = filter === "live" ? all.filter(isLiveNow) : all;

  return (
    <div className="mx-auto max-w-[1600px] px-4 pb-8 pt-10 sm:px-8 lg:px-16">
      <div className="mb-8 flex flex-wrap items-end justify-between gap-6">
        <div>
          <p className="itv-eyebrow">Live TV · Free · No sign-up</p>
          <h1 className="mt-2 font-display text-[44px] font-extrabold leading-[0.9] tracking-[-0.02em] sm:text-[64px]">
            Always on.
          </h1>
          <p className="mt-3 max-w-xl text-[15px] text-itv-muted">
            {all.length ? `${all.length} channel${all.length === 1 ? "" : "s"}, around the clock. Pick one and it starts where the broadcast is.` : "Channels around the clock."}
          </p>
        </div>
        <PillFilter
          options={[
            { value: "all", label: "All channels" },
            { value: "live", label: "On now" },
          ]}
          value={filter}
          onChange={setFilter}
        />
      </div>

      {!isLoading && !error && channels.length ? (
        <div className="mb-8 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {channels.map((c) => {
            const cur = c.items?.find((it) => new Date(it.start_time).getTime() <= now && new Date(it.end_time).getTime() > now);
            return (
              <Link key={c.id} href={`/live/${c.slug}`} className="group flex items-center gap-4 border border-itv-border bg-itv-surface p-4 transition-colors hover:border-itv-muted">
                <span className="font-display text-[40px] font-extrabold leading-none tabular-nums text-itv-faint">{String(c.number ?? 0).padStart(2, "0")}</span>
                <span className="min-w-0">
                  <span className="itv-eyebrow flex items-center gap-1.5 text-[10px]">
                    {cur ? <><span className="h-1.5 w-1.5 rounded-full bg-itv-live" /><span className="text-itv-text">On now</span></> : "Off air"}
                  </span>
                  <span className="mt-1 block truncate text-[15px] font-semibold">{cur?.title ?? c.name}</span>
                  <span className="block truncate text-[12px] text-itv-muted">{cur ? c.name : "Nothing scheduled right now"}</span>
                </span>
              </Link>
            );
          })}
        </div>
      ) : null}

      {isLoading ? (
        <div className="space-y-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-16 w-full" />
          ))}
        </div>
      ) : error ? (
        <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-itv-border py-12 text-center">
          <p className="text-sm text-itv-muted">The guide isn&rsquo;t loading right now.</p>
          <Button variant="subtle" size="sm" onClick={() => mutate()}>
            Retry
          </Button>
        </div>
      ) : channels.length ? (
        <ChannelGuide channels={channels} />
      ) : (
        <p className="rounded-lg border border-dashed border-itv-border py-12 text-center text-sm text-itv-muted">
          {filter === "live" ? "Nothing is scheduled on any channel right now." : "No channels yet. Check back soon."}
        </p>
      )}
    </div>
  );
}
