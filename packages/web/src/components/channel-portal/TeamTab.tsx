"use client";
import { useState } from "react";
import useSWR from "swr";
import { api, swrFetcher } from "@/lib/api";
import { useToast } from "@/components/ui/Toast";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { apiError, fieldLabelClass, selectClass } from "./shared";

interface Member {
  id: string;
  email: string;
  display_name: string | null;
  role: "owner" | "manager";
}

interface Invite {
  id: string;
  email: string;
  role: "owner" | "manager";
}

export function TeamTab({ channelId, canManage }: { channelId: string; canManage: boolean }) {
  const { toast } = useToast();
  const { data, mutate } = useSWR<{ members: Member[]; invites: Invite[] }>(
    `/api/portal/channels/${channelId}/members`,
    swrFetcher,
    { shouldRetryOnError: false }
  );
  const members = data?.members ?? [];
  const invites = data?.invites ?? [];

  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"manager" | "owner">("manager");
  const [busy, setBusy] = useState(false);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api.post(`/api/portal/channels/${channelId}/members`, { email, role });
      const invited = (r.data?.data as { status?: string })?.status === "invited";
      toast(
        invited
          ? {
              title: "Invite sent",
              description: "They don\u2019t have an account yet. They join the team when they sign up with this email.",
            }
          : { title: "Added to the team" }
      );
      setEmail("");
      void mutate();
    } catch (err) {
      toast({
        title: "Couldn\u2019t add them",
        description: apiError(err, "Try again"),
        variant: "error",
      });
    } finally {
      setBusy(false);
    }
  };

  const cancelInvite = async (id: string) => {
    setRemovingId(id);
    try {
      await api.delete(`/api/portal/channels/${channelId}/invites/${id}`);
      void mutate();
    } catch (err) {
      toast({
        title: "Couldn\u2019t cancel the invite",
        description: apiError(err, "Try again"),
        variant: "error",
      });
    } finally {
      setRemovingId(null);
    }
  };

  const remove = async (id: string) => {
    setRemovingId(id);
    try {
      await api.delete(`/api/portal/channels/${channelId}/members/${id}`);
      void mutate();
    } catch (err) {
      toast({
        title: "Couldn\u2019t remove them",
        description: apiError(err, "Try again"),
        variant: "error",
      });
    } finally {
      setRemovingId(null);
      setConfirmId(null);
    }
  };

  return (
    <div className="max-w-2xl">
      <p className="mb-4 text-[12px] text-itv-muted">
        Owners can schedule, edit the channel and manage this team. Managers can schedule and
        edit the channel.
      </p>

      <div className="mb-6 border border-itv-border">
        {members.map((m) => (
          <div
            key={m.id}
            className="flex items-center justify-between gap-3 border-b border-itv-border px-4 py-3 last:border-b-0"
          >
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{m.display_name ?? m.email}</p>
              <p className="truncate text-[12px] text-itv-muted">{m.email}</p>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              <Badge tone={m.role === "owner" ? "accent" : "neutral"}>{m.role}</Badge>
              {canManage &&
                (confirmId === m.id ? (
                  <button
                    onClick={() => remove(m.id)}
                    disabled={removingId === m.id}
                    className="text-[11px] font-bold text-itv-live disabled:opacity-40"
                  >
                    {removingId === m.id ? "Removing…" : "Confirm remove?"}
                  </button>
                ) : (
                  <button
                    onClick={() => setConfirmId(m.id)}
                    className="text-[11px] text-itv-muted hover:text-itv-live"
                  >
                    Remove
                  </button>
                ))}
            </div>
          </div>
        ))}
        {invites.map((inv) => (
          <div
            key={inv.id}
            className="flex items-center justify-between gap-3 border-b border-itv-border px-4 py-3 last:border-b-0"
          >
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{inv.email}</p>
              <p className="text-[12px] text-itv-muted">
                Invited as {inv.role}. Joins when they sign up with this email.
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              <Badge tone="warn">Invited</Badge>
              {canManage && (
                <button
                  onClick={() => cancelInvite(inv.id)}
                  disabled={removingId === inv.id}
                  className="text-[11px] text-itv-muted hover:text-itv-live disabled:opacity-40"
                >
                  {removingId === inv.id ? "Cancelling…" : "Cancel invite"}
                </button>
              )}
            </div>
          </div>
        ))}
        {!members.length && !invites.length && (
          <p className="p-4 text-sm text-itv-muted">
            No one is assigned to this channel yet.
          </p>
        )}
      </div>

      {canManage ? (
        <form onSubmit={add} className="space-y-3 border border-itv-border bg-itv-surface p-4">
          <h2 className="text-[13px] font-extrabold">Add someone</h2>
          <div className="grid gap-3 sm:grid-cols-[1fr_160px]">
            <Input
              label="Their Influence TV email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
            <label className="block">
              <span className={fieldLabelClass}>Role</span>
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as "manager" | "owner")}
                className={selectClass}
              >
                <option value="manager">Manager</option>
                <option value="owner">Owner</option>
              </select>
            </label>
          </div>
          <p className="text-[12px] text-itv-muted">
            No account yet? They get an email invite. Joining the team also lets them upload.
          </p>
          <Button type="submit" disabled={busy}>
            {busy ? "Adding…" : "Add to team"}
          </Button>
        </form>
      ) : (
        <p className="text-[12px] text-itv-muted">Only a channel owner can change the team.</p>
      )}
    </div>
  );
}
