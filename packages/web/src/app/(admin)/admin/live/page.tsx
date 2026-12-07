"use client";
import { useState } from "react";
import useSWR from "swr";
import { swrFetcher } from "@/lib/api";
import { GoLiveStudio } from "@/components/schedule/GoLiveStudio";

interface Channel { id: string; name: string }

export default function AdminGoLivePage() {
  const { data } = useSWR<{ channels: Channel[] }>("/api/admin/channels", swrFetcher, { shouldRetryOnError: false });
  const channels = data?.channels ?? [];
  const [channelId, setChannelId] = useState("");
  const active = channelId || channels[0]?.id || "";
  return (
    <div className="px-6 py-6">
      <h1 className="mb-1 text-[22px] font-black">Go Live</h1>
      <p className="mb-5 max-w-3xl text-[12px] text-itv-muted">
        Connect your source and check the picture first. Nothing reaches viewers until you press Go live.
      </p>
      <select value={active} onChange={(e) => setChannelId(e.target.value)} aria-label="Channel" className="mb-5 border border-itv-border bg-itv-surface2 px-3 py-2 text-sm outline-none focus:ring-1 focus:ring-itv-accent">
        {channels.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      {active ? <GoLiveStudio key={active} channelId={active} /> : null}
    </div>
  );
}
