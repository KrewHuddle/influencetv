"use client";
import Link from "next/link";
import useSWR from "swr";
import { swrFetcher } from "@/lib/api";
import { Badge } from "@/components/ui/Badge";
import { Spinner } from "@/components/ui/Spinner";
import type { PortalChannel } from "@/components/channel-portal/shared";

export default function MyChannelsPage() {
  const { data, error, isLoading } = useSWR<{ channels: PortalChannel[] }>(
    "/api/portal/channels",
    swrFetcher,
    { shouldRetryOnError: false }
  );
  const channels = data?.channels ?? [];

  return (
    <div className="px-6 py-6">
      <h1 className="mb-1 text-[22px] font-black">My Channels</h1>
      <p className="mb-6 text-[12px] text-itv-muted">
        Program your channel, manage its library and team.
      </p>

      {isLoading ? (
        <Spinner />
      ) : error ? (
        <p className="text-sm text-itv-live">Couldn\u2019t load your channels. Refresh to try again.</p>
      ) : channels.length === 0 ? (
        <div className="max-w-xl border border-itv-border bg-itv-surface p-5">
          <p className="text-sm font-medium">You don\u2019t run a channel yet.</p>
          <p className="mt-1 text-[13px] text-itv-muted">
            Channels are assigned by the Influence TV network team. Once you\u2019re added as an
            owner or manager, your channel appears here.
          </p>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {channels.map((c) => (
            <Link
              key={c.id}
              href={`/studio/channels/${c.id}`}
              className="border border-itv-border bg-itv-surface p-4 hover:bg-itv-surface2"
            >
              <div className="mb-3 flex items-center justify-between gap-2">
                <Badge tone={c.status === "active" ? "live" : "neutral"} dot={c.status === "active"}>
                  {c.status === "active" ? "On air" : c.status}
                </Badge>
                <span className="text-[11px] uppercase tracking-wide text-itv-faint">
                  {c.access === "staff" ? "Network staff" : c.access}
                </span>
              </div>
              <p className="truncate text-base font-bold">{c.name}</p>
              <p className="mt-1 truncate text-[12px] text-itv-muted">
                {c.genre ?? "No genre set"}
              </p>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
