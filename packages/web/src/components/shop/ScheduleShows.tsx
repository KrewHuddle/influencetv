"use client";

import { useState } from "react";
import useSWR from "swr";
import { api, apiPost, swrFetcher } from "@/lib/api";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { LinedUpItems } from "@/components/shop/LinedUpItems";

interface MyShow {
  id: string;
  title: string | null;
  description: string | null;
  starts_at: string | null;
  status: "scheduled" | "live";
  channel_id: string | null;
  channel_name: string | null;
}

const errMsg = (e: unknown, fallback: string) =>
  (e as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message ?? fallback;

/**
 * Schedule shows ahead of time (they list on Haggle TV's Live & upcoming page,
 * and followers get an alert when you go live). Go live with one from here.
 */
export function ScheduleShows({
  channelId,
  live,
  onGoLive,
}: {
  channelId: string | null;
  live: boolean;
  onGoLive: (showId: string) => void;
}) {
  const { toast } = useToast();
  const { data, mutate } = useSWR<{ shows: MyShow[] }>("/api/live-shops/mine", swrFetcher);
  const [title, setTitle] = useState("");
  const [desc, setDesc] = useState("");
  const [at, setAt] = useState("");
  const [busy, setBusy] = useState(false);

  const schedule = async () => {
    if (!channelId) {
      toast({ title: "Pick the channel you'll be live on first", variant: "error" });
      return;
    }
    if (!title.trim() || !at) {
      toast({ title: "Give the show a name and a time", variant: "error" });
      return;
    }
    setBusy(true);
    try {
      await apiPost("/api/live-shops", { channelId, title: title.trim(), description: desc.trim() || undefined, startsAt: new Date(at).toISOString() });
      setTitle("");
      setDesc("");
      setAt("");
      void mutate();
      toast({ title: "Show scheduled", description: "It's on the Live & upcoming page." });
    } catch (e) {
      toast({ title: "Couldn't schedule it", description: errMsg(e, "Try again."), variant: "error" });
    } finally {
      setBusy(false);
    }
  };

  const cancel = async (id: string) => {
    await api.delete(`/api/live-shops/${id}`).catch(() => undefined);
    void mutate();
  };

  const upcoming = (data?.shows ?? []).filter((s) => s.status === "scheduled");
  const field = "rounded border border-itv-border bg-itv-bg px-2 py-1.5 text-sm";
  return (
    <div className="space-y-3 rounded-lg border border-itv-border bg-itv-surface p-4">
      <p className="text-[11px] font-medium uppercase tracking-wide text-itv-faint">Scheduled shows</p>
      {upcoming.length === 0 && <p className="text-xs text-itv-muted">No shows scheduled. Schedule one so followers know when to tune in.</p>}
      <ul className="space-y-2">
        {upcoming.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center gap-2 text-sm">
            <span className="flex-1">
              <strong>{s.title}</strong>{" "}
              <span className="text-itv-muted">
                · {s.starts_at ? new Date(s.starts_at).toLocaleString() : "no time"}
                {s.channel_name ? ` · ${s.channel_name}` : ""}
              </span>
            </span>
            {!live && (
              <Button size="sm" onClick={() => onGoLive(s.id)}>
                Go live with this show
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => void cancel(s.id)}>
              Cancel
            </Button>
            <div className="w-full">
              <LinedUpItems showId={s.id} channelId={s.channel_id} live={false} />
            </div>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        <input aria-label="Show name" placeholder="Show name (e.g. Friday Night Sneakers)" value={title} onChange={(e) => setTitle(e.target.value)} className={`${field} min-w-[14rem] flex-1`} />
        <input aria-label="Date and time" type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} className={field} />
      </div>
      <input aria-label="What you'll sell" placeholder="What you'll sell (optional)" value={desc} onChange={(e) => setDesc(e.target.value)} className={`${field} w-full`} />
      <Button size="sm" disabled={busy} onClick={() => void schedule()}>
        Schedule show
      </Button>
    </div>
  );
}
