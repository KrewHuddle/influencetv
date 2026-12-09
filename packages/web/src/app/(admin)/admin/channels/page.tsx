"use client";
import { useState } from "react";
import Link from "next/link";
import useSWR from "swr";
import { api, swrFetcher } from "@/lib/api";
import { useToast } from "@/components/ui/Toast";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Modal } from "@/components/ui/Modal";

interface Channel {
  id: string; name: string; slug: string; genre?: string | null;
  status: string; viewer_count: number; requires_premium: boolean; is_main: boolean; mode: "live" | "on_demand" | "playlist";
  owners?: string | null; invited_owners?: string | null;
  review_status?: "draft" | "submitted" | "approved"; submitted_at?: string | null;
  suspended_at?: string | null; suspension_reason?: string | null; suspension_note?: string | null;
  plan?: "partner" | "pro" | "plus"; plan_status?: string | null; payouts_enabled?: boolean; payment_failed_at?: string | null;
  is_network?: boolean; comp_plan?: "pro" | "plus" | null;
}

const PLAN_NAME = { partner: "Partner", pro: "Channel Pro", plus: "Channel Plus" } as const;
const REASONS = [
  { value: "non_payment", label: "Non-payment" },
  { value: "content", label: "Content violation" },
  { value: "terms", label: "Agreement / terms violation" },
  { value: "other", label: "Other" },
];
const errMsg = (err: unknown) =>
  (err as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message;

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

  const setNetwork = async (c: Channel, isNetwork: boolean) => {
    setBusyId(c.id);
    try {
      const r = await api.post(`/api/admin/channels/${c.id}/network`, { isNetwork });
      const moved = (r.data?.data as { movedToPlaylist?: boolean } | undefined)?.movedToPlaylist;
      toast({
        title: isNetwork
          ? `${c.name} is a network channel: every feature, no plan`
          : `${c.name} is on its ${PLAN_NAME[c.plan ?? "partner"]} plan${moved ? " and is now a playlist channel" : ""}`,
      });
      void mutate();
    } catch (err) {
      const msg = (err as { response?: { data?: { error?: { message?: string } } } }).response?.data?.error?.message;
      toast({ title: "Couldn't update channel", description: msg, variant: "error" });
    } finally {
      setBusyId(null);
    }
  };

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

  const [dialog, setDialog] = useState<{ kind: "review" | "suspend"; channel: Channel } | null>(null);
  const [reason, setReason] = useState("content");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  const closeDialog = () => {
    setDialog(null);
    setNote("");
    setReason("content");
  };

  const lift = async (c: Channel) => {
    setBusyId(c.id);
    try {
      await api.post(`/api/admin/channels/${c.id}/unsuspend`);
      toast({ title: `${c.name} is back on the air`, description: "Its team was emailed." });
      void mutate();
    } catch (err) {
      toast({ title: "Couldn't lift the suspension", description: errMsg(err), variant: "error" });
    } finally {
      setBusyId(null);
    }
  };

  const submitDialog = async (action: "approve" | "changes" | "suspend") => {
    if (!dialog) return;
    const c = dialog.channel;
    setSaving(true);
    try {
      if (action === "suspend") {
        await api.post(`/api/admin/channels/${c.id}/suspend`, { reason, note });
        toast({ title: `${c.name} is suspended`, description: "It's off the air and its team was emailed." });
      } else {
        await api.post(`/api/admin/channels/${c.id}/review`, { decision: action, note });
        toast({
          title: action === "approve" ? `${c.name} is approved and live` : "Changes requested",
          description: "Its team was emailed.",
        });
      }
      closeDialog();
      void mutate();
    } catch (err) {
      toast({ title: "That didn't work", description: errMsg(err), variant: "error" });
    } finally {
      setSaving(false);
    }
  };

  const channels = data?.channels ?? [];

  return (
    <div className="px-6 py-6">
      <h1 className="mb-6 text-[22px] font-black">Channels</h1>
      <NonPaymentSetting />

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
              <p className="text-[11px] text-itv-faint">{c.genre ?? "—"} · {c.status} · {c.viewer_count} viewers · {c.is_network ? "Network channel" : `${PLAN_NAME[c.plan ?? "partner"]}${c.comp_plan ? " (comped)" : ""}`}{c.payouts_enabled ? " · payouts connected" : ""}</p>
              <p className="mt-1 flex flex-wrap gap-1.5">
                {c.suspended_at ? (
                  <span className="bg-itv-live px-1.5 py-0.5 text-[10px] font-bold uppercase text-white" title={c.suspension_note ?? undefined}>
                    Suspended · {REASONS.find((r) => r.value === c.suspension_reason)?.label ?? "Other"}
                  </span>
                ) : null}
                {c.review_status === "submitted" ? (
                  <span className="bg-itv-gold px-1.5 py-0.5 text-[10px] font-bold uppercase text-black">Waiting for review</span>
                ) : null}
                {c.review_status === "draft" ? (
                  <span className="border border-itv-border px-1.5 py-0.5 text-[10px] font-bold uppercase text-itv-muted">Setting up · hidden</span>
                ) : null}
                {c.payment_failed_at ? (
                  <span className="border border-itv-warn px-1.5 py-0.5 text-[10px] font-bold uppercase text-itv-warn">Payment failed</span>
                ) : null}
              </p>
              <p className="text-[11px] text-itv-muted">
                {c.owners
                  ? `Owner: ${c.owners}`
                  : c.invited_owners
                    ? `Owner invited: ${c.invited_owners} (hasn't signed up yet)`
                    : "No owner assigned — run by the network"}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {c.review_status && c.review_status !== "approved" ? (
                <button
                  onClick={() => setDialog({ kind: "review", channel: c })}
                  className="bg-itv-accent px-3 py-1 text-[11px] font-bold uppercase tracking-[1px] text-itv-on-accent"
                >
                  Review
                </button>
              ) : null}
              {c.suspended_at ? (
                <button
                  onClick={() => lift(c)}
                  disabled={busyId === c.id}
                  className="border border-itv-success px-3 py-1 text-[11px] font-bold uppercase tracking-[1px] text-itv-success disabled:opacity-40"
                >
                  Lift suspension
                </button>
              ) : (
                <button
                  onClick={() => setDialog({ kind: "suspend", channel: c })}
                  className="border border-itv-live px-3 py-1 text-[11px] font-bold uppercase tracking-[1px] text-itv-live"
                >
                  Suspend
                </button>
              )}
              <Link
                href={`/studio/channels/${c.id}`}
                className="border border-itv-border px-3 py-1 text-[11px] font-bold uppercase tracking-[1px] hover:bg-itv-hover"
              >
                Manage
              </Link>
              {!c.is_main ? (
                <button
                  onClick={() => setNetwork(c, !c.is_network)}
                  disabled={busyId === c.id}
                  title={c.is_network ? "Put it on its plan (Partner, Pro or Plus)" : "Run by Influence TV: every feature, no plan or bill"}
                  className="border border-itv-border px-3 py-1 text-[11px] font-bold uppercase tracking-[1px] hover:bg-itv-hover disabled:opacity-40"
                >
                  {c.is_network ? "Remove network" : "Make network"}
                </button>
              ) : null}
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
      <Modal
        open={dialog !== null}
        onOpenChange={(o) => (o ? null : closeDialog())}
        title={dialog ? (dialog.kind === "suspend" ? `Suspend ${dialog.channel.name}` : `Review ${dialog.channel.name}`) : ""}
      >
        {dialog?.kind === "suspend" ? (
          <div className="space-y-3">
            <p className="text-[13px] text-itv-muted">
              It goes off the air everywhere, its ads stop, payouts are held, and its studio becomes read-only. Its team is emailed the reason.
            </p>
            <label className="block">
              <span className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-itv-muted">Reason</span>
              <select value={reason} onChange={(e) => setReason(e.target.value)} className="w-full rounded-md border border-itv-border bg-itv-bg px-3 py-2 text-[14px]">
                {REASONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
              </select>
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-itv-muted">Note to the channel (optional)</span>
              <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={1000} className="w-full rounded-md border border-itv-border bg-itv-bg px-3 py-2 text-[14px]" />
            </label>
            <Button className="w-full" isLoading={saving} onClick={() => void submitDialog("suspend")}>Suspend channel</Button>
          </div>
        ) : dialog ? (
          <div className="space-y-3">
            <p className="text-[13px] text-itv-muted">
              {dialog.channel.review_status === "submitted"
                ? "The team finished setup and asked for review. Check the channel under Manage before you decide."
                : "This channel hasn't been submitted yet. You can still approve it now."}
            </p>
            <Button className="w-full" isLoading={saving} onClick={() => void submitDialog("approve")}>Approve and put it on the air</Button>
            {dialog.channel.review_status === "submitted" ? (
              <>
                <label className="block pt-2">
                  <span className="mb-1.5 block text-xs font-medium uppercase tracking-wide text-itv-muted">Or ask for changes</span>
                  <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={1000} placeholder="What needs to change before it can go live?" className="w-full rounded-md border border-itv-border bg-itv-bg px-3 py-2 text-[14px]" />
                </label>
                <Button variant="subtle" className="w-full" disabled={!note.trim() || saving} onClick={() => void submitDialog("changes")}>Send back with changes</Button>
              </>
            ) : null}
          </div>
        ) : null}
      </Modal>
    </div>
  );
}

function NonPaymentSetting() {
  const { toast } = useToast();
  const { data, mutate } = useSWR<{ action: "downgrade" | "suspend"; graceDays: number }>(
    "/api/admin/settings/non-payment",
    swrFetcher,
    { shouldRetryOnError: false }
  );
  if (!data) return null;
  const save = async (action: string) => {
    try {
      await api.put("/api/admin/settings/non-payment", { action });
      toast({ title: "Saved" });
      void mutate();
    } catch (err) {
      toast({ title: "Couldn't save", description: errMsg(err), variant: "error" });
    }
  };
  return (
    <div className="mb-6 flex flex-wrap items-center gap-3 border border-itv-border bg-itv-surface p-4 text-[13px]">
      <span className="font-bold">When a paid channel is {data.graceDays} days late paying:</span>
      <select
        value={data.action}
        onChange={(e) => void save(e.target.value)}
        className="rounded-md border border-itv-border bg-itv-bg px-2 py-1 text-[13px]"
      >
        <option value="downgrade">Move it to the free Partner plan (stays on the air)</option>
        <option value="suspend">Suspend it until it pays</option>
      </select>
    </div>
  );
}
