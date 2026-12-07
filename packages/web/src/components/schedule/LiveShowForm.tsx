"use client";
import { useState } from "react";
import useSWR from "swr";
import { api, swrFetcher } from "@/lib/api";
import { useToast } from "@/components/ui/Toast";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";

const LENGTHS = [
  [30, "30 minutes"],
  [60, "1 hour"],
  [90, "1 hour 30 minutes"],
  [120, "2 hours"],
  [180, "3 hours"],
] as const;

/**
 * Schedule a live show on a channel, and show where to send the live feed.
 * At the start time the channel switches to the feed; when the slot ends (or
 * the feed stops) it returns to the schedule.
 */
export function LiveShowForm({ channelId, onAdded }: { channelId: string; onAdded: () => void }) {
  const { toast } = useToast();
  const [title, setTitle] = useState("");
  const [start, setStart] = useState("");
  const [minutes, setMinutes] = useState("60");
  const [busy, setBusy] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const { data } = useSWR<{ server: string; streamKey: string | null }>(
    channelId ? `/api/channels/${channelId}/live-input` : null,
    swrFetcher,
    { shouldRetryOnError: false, revalidateOnFocus: false }
  );

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const s = new Date(start);
      await api.post(`/api/channels/${channelId}/schedule`, {
        isLive: true,
        title: title.trim(),
        startTime: s.toISOString(),
        endTime: new Date(s.getTime() + Number(minutes) * 60_000).toISOString(),
      });
      toast({ title: "Live show scheduled" });
      setTitle("");
      onAdded();
    } catch (err) {
      const code = (err as { response?: { data?: { error?: { code?: string; message?: string } } } }).response?.data?.error;
      toast({
        title: "Couldn’t schedule the live show",
        description: code?.code === "SCHEDULE_OVERLAP" ? "Something is already scheduled in that time." : code?.message ?? "Try again",
        variant: "error",
      });
    } finally {
      setBusy(false);
    }
  };

  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast({ title: `${what} copied` });
    } catch {
      toast({ title: "Couldn’t copy", variant: "error" });
    }
  };

  const select =
    "h-10 w-full border border-itv-border bg-itv-surface2 px-3 text-sm text-itv-text outline-none focus:border-itv-muted";
  const label = "mb-1.5 block text-xs font-medium uppercase tracking-wide text-itv-muted";

  return (
    <form onSubmit={add} className="space-y-3 border border-itv-border bg-itv-surface p-4">
      <h2 className="text-[13px] font-extrabold">Schedule a live show</h2>
      <Input label="Show title" value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={200} />
      <Input label="Starts" type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} required />
      <label className="block">
        <span className={label}>Length</span>
        <select value={minutes} onChange={(e) => setMinutes(e.target.value)} className={select}>
          {LENGTHS.map(([m, text]) => (
            <option key={m} value={m}>{text}</option>
          ))}
        </select>
      </label>
      <p className="text-[12px] text-itv-muted">
        The channel switches to your live feed at the start time and returns to the schedule when the slot ends. If the
        feed isn&rsquo;t up, viewers see the holding screen.
      </p>
      <Button type="submit" variant="ghost" className="w-full" disabled={busy}>
        {busy ? "Adding…" : "Add live show"}
      </Button>

      {data?.streamKey ? (
        <div className="space-y-2 border-t border-itv-border pt-3 text-[12px]">
          <p className="font-bold">Where to send your feed (OBS, vMix, an encoder)</p>
          <div className="flex items-center justify-between gap-2">
            <span className="min-w-0">
              <span className="block text-itv-muted">Server</span>
              <span className="block truncate font-mono">{data.server}</span>
            </span>
            <button type="button" onClick={() => copy(data.server, "Server")} className="shrink-0 font-bold text-itv-accent">Copy</button>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="min-w-0">
              <span className="block text-itv-muted">Stream key</span>
              <span className="block truncate font-mono">{showKey ? data.streamKey : "••••••••••••••••"}</span>
            </span>
            <span className="flex shrink-0 gap-3">
              <button type="button" onClick={() => setShowKey((v) => !v)} className="font-bold text-itv-muted">{showKey ? "Hide" : "Show"}</button>
              <button type="button" onClick={() => copy(data.streamKey!, "Stream key")} className="font-bold text-itv-accent">Copy</button>
            </span>
          </div>
          <p className="text-itv-muted">Keep the key private. Anyone with it can go live on this channel during a live slot.</p>
        </div>
      ) : null}
    </form>
  );
}
