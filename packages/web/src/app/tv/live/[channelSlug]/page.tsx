"use client";
import { useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import useSWR, { useSWRConfig } from "swr";
import { swrFetcher } from "@/lib/api";
import { useTuneIn } from "@/hooks/useTuneIn";
import { TVPlayer } from "@/components/tv/TVPlayer";
import { useTVNav } from "@/components/tv/useTVNav";

interface Channel {
  id: string;
  name: string;
  slug: string;
  number?: number | null;
  status?: string;
  hls_output_url?: string | null;
  current_show?: string | null;
  mode?: "live" | "on_demand";
}

export default function TVLivePage() {
  const { channelSlug } = useParams<{ channelSlug: string }>();
  const router = useRouter();
  const { mutate } = useSWRConfig();
  const back = useCallback(() => (window.history.length > 1 ? router.back() : router.push("/tv")), [router]);
  useTVNav({ onBack: back });

  const { data: chData, isLoading } = useSWR<{ channel: Channel }>(`/api/channels/slug/${channelSlug}`, swrFetcher, { shouldRetryOnError: false });
  const { data: all } = useSWR<{ channels: Channel[] }>("/api/channels", swrFetcher, { shouldRetryOnError: false });
  const channel = chData?.channel;
  const { currentItem, elapsedSeconds } = useTuneIn(channel?.id ?? null);

  // Where to join a YouTube slot: fixed once per video, or each poll's later
  // offset would restart the player.
  const yt = currentItem?.youtubeVideoId ?? null;
  const [join, setJoin] = useState<{ id: string; at: number } | null>(null);
  useEffect(() => {
    setJoin((j) => (yt ? (j?.id === yt ? j : { id: yt, at: elapsedSeconds }) : null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [yt]);

  // Up/Down: next or previous channel that has something on.
  const surf = useCallback(
    (key: string) => {
      if (key !== "ArrowUp" && key !== "ArrowDown") return false;
      const list = (all?.channels ?? []).filter((c) => c.mode !== "on_demand" && (c.current_show || c.hls_output_url));
      if (list.length < 2 || !channel) return false;
      const at = list.findIndex((c) => c.id === channel.id);
      const next = list[(Math.max(at, 0) + (key === "ArrowUp" ? 1 : -1) + list.length) % list.length];
      router.replace(`/tv/live/${next.slug}`);
      return true;
    },
    [all, channel, router]
  );

  const refresh = useCallback(() => {
    if (channel) void mutate(`/api/channels/${channel.id}/now-playing`);
  }, [channel, mutate]);

  if (isLoading) return <div className="fixed inset-0 bg-black" />;

  const streamOn = Boolean(channel?.hls_output_url && channel.status === "active");
  if (!channel || (!yt && !streamOn)) {
    return (
      <div className="fixed inset-0 grid place-items-center bg-itv-bg text-center">
        <div>
          <p className="itv-eyebrow text-[1.1vw]">{channel ? `CH ${channel.number ?? ""}` : "Live TV"}</p>
          <p className="mt-[0.6vw] font-display text-[4vw] font-bold leading-none">{channel?.name ?? "Channel unavailable"}</p>
          <p className="mt-[1.2vw] text-[1.5vw] text-itv-muted">{channel ? "This channel is off air right now." : "We couldn’t load this channel."}</p>
          <p className="mt-[0.6vw] text-[1.2vw] text-itv-faint">▲ ▼ Change channel · Back to exit</p>
          <KeyCatcher onKey={surf} />
        </div>
      </div>
    );
  }

  return (
    <TVPlayer
      youtubeVideoId={yt}
      hlsUrl={yt ? null : channel.hls_output_url}
      mode="live"
      title={currentItem?.title ?? channel.current_show ?? channel.name}
      subtitle={`CH ${channel.number ?? ""} · ${channel.name}`}
      startAt={yt ? (join?.id === yt ? join.at : elapsedSeconds) : 0}
      hint="▲ ▼ Change channel · Select Pause · Back to exit"
      onKey={surf}
      onEnded={refresh}
    />
  );
}

/** Lets Up/Down change channel from the off-air card too. */
function KeyCatcher({ onKey }: { onKey: (key: string) => boolean }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (onKey(e.key)) e.preventDefault();
    };
    window.addEventListener("keydown", h, true);
    return () => window.removeEventListener("keydown", h, true);
  }, [onKey]);
  return null;
}
