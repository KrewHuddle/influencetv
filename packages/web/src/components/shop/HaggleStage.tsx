"use client";

import { useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { useToast } from "@/components/ui/Toast";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { GoLiveStudio } from "@/components/schedule/GoLiveStudio";

export interface HaggleTvInfo {
  channel: { id: string; slug: string; name: string };
  stage: {
    id: string;
    title: string;
    sellerName: string | null;
    status: "setup" | "live";
    minutes: number;
    endsAt: string | null;
    setupUntil: string | null;
    liveShopId: string | null;
    mine: boolean;
  } | null;
  upcoming: Array<{ id: string; title: string; starts_at: string; seller_name: string | null; mine: boolean }>;
  canGoLive: boolean;
  payoutsReady?: boolean;
  maxMinutes: number;
}

const clock = (s: string) => new Date(s).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const when = (s: string) => new Date(s).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" });
const errMsg = (e: unknown) => (e as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message;
const select = "h-10 w-full border border-itv-border bg-itv-surface2 px-3 text-sm text-itv-text outline-none focus:border-itv-muted";

/**
 * Haggle TV, the shared live channel: take the stage, connect a camera (this
 * device, streaming software or a phone app), go live, sell, give it back.
 */
export function HaggleStage({ info, onChanged }: { info: HaggleTvInfo; onChanged: () => void }) {
  const { toast } = useToast();
  const [title, setTitle] = useState("");
  const [minutes, setMinutes] = useState("60");
  const [busy, setBusy] = useState(false);
  const stage = info.stage;

  const take = async () => {
    setBusy(true);
    try {
      await api.post("/api/haggle-tv/stage", { title: title.trim(), minutes: Number(minutes) });
      toast({ title: "Haggle TV is yours", description: "Connect your camera, then press Go live." });
      onChanged();
    } catch (e) {
      toast({ title: "Couldn't take the stage", description: errMsg(e) ?? "Try again.", variant: "error" });
      onChanged();
    } finally {
      setBusy(false);
    }
  };
  const giveBack = async () => {
    setBusy(true);
    try {
      await api.delete("/api/haggle-tv/stage");
      toast({ title: "Haggle TV is open for the next seller" });
      onChanged();
    } catch (e) {
      toast({ title: "Couldn't give the stage back", description: errMsg(e) ?? "Try again.", variant: "error" });
    } finally {
      setBusy(false);
    }
  };

  const next = info.upcoming.filter((u) => !u.mine).slice(0, 3);

  if (!info.canGoLive) {
    return (
      <div className="mb-5 border border-itv-border bg-itv-surface p-4 text-[13px]">
        <p className="font-extrabold">Go live on Haggle TV</p>
        <p className="mt-1 text-itv-muted">
          Haggle TV is open to approved sellers. <Link href="/sell" className="font-bold text-itv-accent">Apply to sell</Link> and you can go live as soon as you&rsquo;re approved.
        </p>
      </div>
    );
  }

  if (!info.payoutsReady && !stage?.mine) {
    return (
      <div className="mb-5 border border-itv-border bg-itv-surface p-4 text-[13px]">
        <p className="font-extrabold">Go live on Haggle TV</p>
        <p className="mt-1 text-itv-muted">Finish payouts setup (above) and you can take the stage.</p>
      </div>
    );
  }

  if (stage?.mine) {
    return (
      <div className="mb-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 border border-itv-accent bg-itv-surface p-4 text-[13px]">
          <div>
            <p className="font-extrabold">
              {stage.status === "live" ? "You're live on Haggle TV" : "Haggle TV is yours"}: {stage.title}
            </p>
            <p className="mt-0.5 text-itv-muted">
              {stage.status === "live" && stage.endsAt
                ? `Your turn ends at ${clock(stage.endsAt)}. Run auctions, flash deals and giveaways below.`
                : `Connect your camera and press Go live${stage.setupUntil ? ` by ${clock(stage.setupUntil)}` : ""}, or the stage opens for other sellers.`}
            </p>
          </div>
          {stage.status === "setup" ? (
            <Button variant="ghost" size="sm" onClick={giveBack} disabled={busy}>Give the stage back</Button>
          ) : null}
        </div>
        <GoLiveStudio key={stage.id} channelId={info.channel.id} stage={{ title: stage.title, minutes: stage.minutes }} onChanged={onChanged} />
      </div>
    );
  }

  if (stage) {
    return (
      <div className="mb-5 border border-itv-border bg-itv-surface p-4 text-[13px]">
        <p className="font-extrabold">
          {stage.sellerName ?? "Another seller"} {stage.status === "live" ? "is live on Haggle TV" : "is getting ready on Haggle TV"}
        </p>
        <p className="mt-1 text-itv-muted">
          {stage.status === "live" && stage.endsAt
            ? `The stage opens at ${clock(stage.endsAt)}, or sooner if they end early.`
            : `If they don't go live${stage.setupUntil ? ` by ${clock(stage.setupUntil)}` : " soon"}, the stage opens again.`}{" "}
          You can book a later show below so your followers get an alert.
        </p>
      </div>
    );
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void take();
      }}
      className="mb-5 border border-itv-accent bg-itv-surface p-4 text-[13px]"
    >
      <p className="font-extrabold">Go live on Haggle TV</p>
      <p className="mt-1 text-itv-muted">
        Haggle TV is open. Take the stage, connect your camera (this computer, streaming software or a phone app), and go live.
        Only one seller is on at a time.
      </p>
      {next.length ? (
        <p className="mt-2 text-itv-muted">
          Booked next: {next.map((u) => `${u.seller_name ?? "A seller"} at ${when(u.starts_at)}`).join(" · ")}
        </p>
      ) : null}
      <div className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,1fr)_180px_auto] sm:items-end">
        <Input label="Show title" value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={200} placeholder="Sneaker drop: $1 starts" />
        <label className="block">
          <span className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-itv-muted">Length</span>
          <select value={minutes} onChange={(e) => setMinutes(e.target.value)} className={select}>
            <option value="30">30 minutes</option>
            <option value="60">1 hour</option>
            <option value="90">1 hour 30 minutes</option>
            <option value="120">2 hours</option>
            <option value="180">3 hours</option>
          </select>
        </label>
        <Button type="submit" disabled={busy || !title.trim()}>{busy ? "Taking…" : "Take the stage"}</Button>
      </div>
    </form>
  );
}
