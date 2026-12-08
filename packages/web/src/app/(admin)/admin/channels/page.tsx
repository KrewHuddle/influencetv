"use client";
import { useState } from "react";
import Link from "next/link";
import useSWR from "swr";
import { api, swrFetcher } from "@/lib/api";
import { useToast } from "@/components/ui/Toast";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";

interface Channel {
  id: string; name: string; slug: string; genre?: string | null;
  status: string; viewer_count: number; requires_premium: boolean; is_main: boolean; mode: "live" | "on_demand" | "playlist";
  owners?: string | null; invited_owners?: string | null;
}

export default function AdminChannelsPage() {
  const { toast } = useToast();
  const { data, mutate } = useSWR<{ channels: Channel[] }>("/api/admin/channels", swrFetcher, { shouldRetryOnError: false });
  const [name, setName] = useState("");
  const [genre, setGenre] = useState("");
  const [ownerEmail, setOwnerEmail] = useState("");
  const [premium, setPremium] = useState(false);
  const [onboarding, setOnboarding] = useState(false);

  const onboard = async (e: React.FormEvent) => {
    e.preventDefault();
    setOnboarding(true);
    try {
      const r = await api.post("/api/admin/channels/onboard", {
        name,
        genre: genre || undefined,
        ownerEmail,
        requiresPremium: premium,
      });
      const d = r.data?.data as { owner: "added" | "invited"; ownerEmail: string };
      toast({
        title: "Channel created",
        description:
          d.owner === "added"
            ? `${d.ownerEmail} is now the owner.`
            : `${d.ownerEmail} has no account yet. They were emailed an invite and become the owner when they sign up.`,
      });
      setName(""); setGenre(""); setOwnerEmail(""); setPremium(false);
      void mutate();
    } catch (err) {
      const msg = (err as { response?: { data?: { error?: { message?: string } } } })
        ?.response?.data?.error?.message;
      toast({ title: "Couldn't create the channel", description: msg ?? "Try again", variant: "error" });
    } finally {
      setOnboarding(false);
    }
  };

  const [killConfirm, setKillConfirm] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const setRole = async (c: Channel, body: { isMain?: boolean; mode?: string }, done: string) => {
    setBusyId(c.id);
    try {
      await api.post(`/api/admin/channels/${c.id}/role`, body);
      toast({ title: done });
      void mutate();
    } catch (err) {
      const msg = (err as { response?: { data?: { error?: { message?: string } } } }).response?.data?.error?.message;
      toast({ title: "Couldn't update channel", description: msg, variant: "error" });
    } finally {
      setBusyId(null);
    }
  };

  const setStatus = async (c: Channel, status: string) => {
    setBusyId(c.id);
    try {
      await api.patch(`/api/admin/channels/${c.id}`, { status });
      void mutate();
    } catch {
      toast({ title: "Couldn't update channel", variant: "error" });
    } finally {
      setBusyId(null);
    }
  };
  const kill = async (c: Channel) => {
    setBusyId(c.id);
    try {
      await api.post(`/api/admin/channels/${c.id}/kill`);
      toast({ title: "Kill signal sent" });
      void mutate();
    } catch {
      toast({ title: "Kill failed", variant: "error" });
    } finally {
      setBusyId(null);
      setKillConfirm(null);
    }
  };

  const channels = data?.channels ?? [];

  return (
    <div className="px-6 py-6">
      <h1 className="mb-6 text-[22px] font-black">Channels</h1>

      <div className="mb-8 space-y-2">
        {channels.map((c) => (
          <div key={c.id} className="flex flex-wrap items-center justify-between gap-3 border border-itv-border bg-itv-surface p-3">
            <div>
              <p className="text-sm font-bold">
                {c.name} <span className="text-itv-faint">/{c.slug}</span>
                {c.is_main ? <span className="ml-2 bg-itv-accent px-1.5 py-0.5 text-[10px] font-bold uppercase text-itv-on-accent">Main channel</span> : null}
                {c.mode === "on_demand" ? <span className="ml-2 border border-itv-cyan px-1.5 py-0.5 text-[10px] font-bold uppercase text-itv-cyan">On demand</span> : null}
                {c.mode === "playlist" ? <span className="ml-2 border border-itv-cyan px-1.5 py-0.5 text-[10px] font-bold uppercase text-itv-cyan">Playlist channel</span> : null}
              </p>
              <p className="text-[11px] text-itv-faint">{c.genre ?? "—"} · {c.status} · {c.viewer_count} viewers</p>
              <p className="text-[11px] text-itv-muted">
                {c.owners
                  ? `Owner: ${c.owners}`
                  : c.invited_owners
                    ? `Owner invited: ${c.invited_owners} (hasn't signed up yet)`
                    : "No owner assigned — run by the network"}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Link
                href={`/studio/channels/${c.id}`}
                className="border border-itv-border px-3 py-1 text-[11px] font-bold uppercase tracking-[1px] hover:bg-itv-hover"
              >
                Manage
              </Link>
              {!c.is_main && c.mode === "live" ? (
                <button
                  onClick={() => setRole(c, { isMain: true }, `${c.name} is now the main channel`)}
                  disabled={busyId === c.id}
                  title="The home page and the TV app open on the main channel"
                  className="border border-itv-border px-3 py-1 text-[11px] font-bold uppercase tracking-[1px] hover:bg-itv-hover disabled:opacity-40"
                >
                  Make main
                </button>
              ) : null}
              {!c.is_main && c.mode !== "playlist" ? (
                <button
                  onClick={() => setRole(c, { mode: "playlist" }, `${c.name} is now a playlist channel. Build its playlist under Manage.`)}
                  disabled={busyId === c.id}
                  title="Loops a playlist in real time with no rewind. Uses no streaming server."
                  className="border border-itv-border px-3 py-1 text-[11px] font-bold uppercase tracking-[1px] hover:bg-itv-hover disabled:opacity-40"
                >
                  Make playlist channel
                </button>
              ) : null}
              {!c.is_main && c.mode === "playlist" ? (
                <button
                  onClick={() => setRole(c, { mode: "on_demand" }, `${c.name} is now on demand only`)}
                  disabled={busyId === c.id}
                  title="Stop the playlist; keep its page and library"
                  className="border border-itv-border px-3 py-1 text-[11px] font-bold uppercase tracking-[1px] hover:bg-itv-hover disabled:opacity-40"
                >
                  Make on demand
                </button>
              ) : null}
              {!c.is_main && c.mode !== "playlist" ? (
                <button
                  onClick={() => setRole(c, { mode: c.mode === "live" ? "on_demand" : "live" }, c.mode === "live" ? `${c.name} is now on demand only` : `${c.name} is a live channel again`)}
                  disabled={busyId === c.id}
                  title={c.mode === "live" ? "Stop its 24-hour stream; keep its page and library" : "Start its 24-hour stream again"}
                  className="border border-itv-border px-3 py-1 text-[11px] font-bold uppercase tracking-[1px] hover:bg-itv-hover disabled:opacity-40"
                >
                  {c.mode === "live" ? "Make on demand" : "Make live"}
                </button>
              ) : null}
              <button
                onClick={() => setStatus(c, c.status === "active" ? "offline" : "active")}
                disabled={busyId === c.id}
                className="border border-itv-border px-3 py-1 text-[11px] font-bold uppercase tracking-[1px] hover:bg-itv-hover disabled:opacity-40"
              >
                {c.status === "active" ? "Set offline" : "Set active"}
              </button>
              {killConfirm === c.id ? (
                <>
                  <button
                    onClick={() => kill(c)}
                    disabled={busyId === c.id}
                    className="bg-itv-live px-3 py-1 text-[11px] font-bold uppercase tracking-[1px] text-white disabled:opacity-40"
                  >
                    Confirm kill {c.name}?
                  </button>
                  <button
                    onClick={() => setKillConfirm(null)}
                    aria-label="Cancel kill"
                    className="border border-itv-border px-2 py-1 text-[11px] font-bold text-itv-muted hover:bg-itv-hover"
                  >
                    ✕
                  </button>
                </>
              ) : (
                <button
                  onClick={() => setKillConfirm(c.id)}
                  className="bg-itv-live px-3 py-1 text-[11px] font-bold uppercase tracking-[1px] text-white"
                >
                  Kill
                </button>
              )}
            </div>
          </div>
        ))}
        {!channels.length && <p className="text-sm text-itv-faint">No channels.</p>}
      </div>

      <form onSubmit={onboard} className="max-w-lg space-y-3 border border-itv-border bg-itv-surface p-5">
        <div>
          <h2 className="text-[13px] font-extrabold">Onboard a channel</h2>
          <p className="text-[12px] text-itv-muted">
            Creates the channel and hands it to its owner. If they don&apos;t have an account
            yet, they get an email invite and become the owner when they sign up.
          </p>
        </div>
        <Input label="Channel name" value={name} onChange={(e) => setName(e.target.value)} required minLength={2} />
        <Input label="Genre" value={genre} onChange={(e) => setGenre(e.target.value)} />
        <Input label="Owner's email" type="email" value={ownerEmail} onChange={(e) => setOwnerEmail(e.target.value)} required />
        <label className="flex cursor-pointer items-center gap-2 text-sm">
          <input type="checkbox" checked={premium} onChange={(e) => setPremium(e.target.checked)} className="accent-[var(--itv-accent)]" />
          Premium subscribers only
        </label>
        <Button type="submit" className="w-full" disabled={onboarding}>
          {onboarding ? "Creating…" : "Create channel and invite owner"}
        </Button>
      </form>
    </div>
  );
}
