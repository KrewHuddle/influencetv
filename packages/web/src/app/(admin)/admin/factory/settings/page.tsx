"use client";
import { useEffect, useState, type FormEvent } from "react";
import useSWR from "swr";
import { api, swrFetcher } from "@/lib/api";
import { Button, Spinner } from "@/components/ui";
import { ErrorLine, PageHeader, Section } from "@/components/factory/FactoryUI";
import { FACTORY_API, errMsg, fieldCls, formatDate, humanize, labelCls, useFactoryMe } from "@/lib/factory";

interface Settings {
  monthly_budget_cents: number;
  ai_budget_cents: number;
  storage_limit_gb: number;
  max_download_concurrency: number;
  max_download_gb_per_day: number;
  pause_optional_when_over_budget: boolean;
  storage_driver: string;
  local_root: string | null;
}

interface Roles {
  roles: string[];
  grants: Array<{ user_id: string; email: string; username: string | null; role: string; granted_at: string }>;
}

const dollars = (cents: number) => (Number(cents || 0) / 100).toFixed(2);
const toCents = (d: string) => Math.max(0, Math.round((Number(d) || 0) * 100));

export default function FactorySettingsPage() {
  const perms = useFactoryMe();
  const { data, error, isLoading, mutate } = useSWR<Settings>(`${FACTORY_API}/settings`, swrFetcher);
  const [f, setF] = useState({
    monthly: "0",
    ai: "0",
    storage: "1",
    concurrency: "1",
    gbPerDay: "1",
    pause: false,
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!data) return;
    setF({
      monthly: dollars(data.monthly_budget_cents),
      ai: dollars(data.ai_budget_cents),
      storage: String(data.storage_limit_gb ?? 1),
      concurrency: String(data.max_download_concurrency ?? 1),
      gbPerDay: String(data.max_download_gb_per_day ?? 1),
      pause: !!data.pause_optional_when_over_budget,
    });
  }, [data]);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    setSaved(false);
    try {
      await api.put(`${FACTORY_API}/settings`, {
        monthly_budget_cents: toCents(f.monthly),
        ai_budget_cents: toCents(f.ai),
        storage_limit_gb: Math.max(1, Math.round(Number(f.storage) || 1)),
        max_download_concurrency: Math.min(8, Math.max(1, Math.round(Number(f.concurrency) || 1))),
        max_download_gb_per_day: Math.max(1, Math.round(Number(f.gbPerDay) || 1)),
        pause_optional_when_over_budget: f.pause,
      });
      setSaved(true);
      void mutate();
    } catch (e2) {
      setErr(errMsg(e2));
    } finally {
      setBusy(false);
    }
  };

  const ro = !perms.isAdmin;

  return (
    <div className="px-6 py-6">
      <PageHeader title="Factory Settings" subtitle="Budgets, storage and download limits. Only network admins can change these." />
      {error ? <ErrorLine>{errMsg(error)}</ErrorLine> : null}
      {isLoading && !data ? (
        <div className="grid place-items-center py-16">
          <Spinner />
        </div>
      ) : (
        <div className="grid gap-5 xl:grid-cols-2">
          <Section title="Budgets & limits">
            <form onSubmit={save} className="space-y-4">
              <fieldset disabled={ro} className="grid grid-cols-2 gap-3">
                <label>
                  <span className={labelCls}>Monthly budget (USD)</span>
                  <input className={fieldCls} type="number" min={0} step="0.01" value={f.monthly} onChange={(e) => setF({ ...f, monthly: e.target.value })} />
                </label>
                <label>
                  <span className={labelCls}>AI budget (USD / month)</span>
                  <input className={fieldCls} type="number" min={0} step="0.01" value={f.ai} onChange={(e) => setF({ ...f, ai: e.target.value })} />
                </label>
                <label>
                  <span className={labelCls}>Storage limit (GB)</span>
                  <input className={fieldCls} type="number" min={1} value={f.storage} onChange={(e) => setF({ ...f, storage: e.target.value })} />
                </label>
                <label>
                  <span className={labelCls}>Max concurrent downloads (1–8)</span>
                  <input className={fieldCls} type="number" min={1} max={8} value={f.concurrency} onChange={(e) => setF({ ...f, concurrency: e.target.value })} />
                </label>
                <label>
                  <span className={labelCls}>Max download per day (GB)</span>
                  <input className={fieldCls} type="number" min={1} value={f.gbPerDay} onChange={(e) => setF({ ...f, gbPerDay: e.target.value })} />
                </label>
                <label className="flex items-end gap-2 pb-2 text-sm">
                  <input type="checkbox" checked={f.pause} onChange={(e) => setF({ ...f, pause: e.target.checked })} />
                  Pause optional work when over budget
                </label>
              </fieldset>
              <div className="rounded-md border border-itv-border bg-itv-bg px-3 py-2 text-xs text-itv-muted">
                Storage driver: <span className="font-mono text-itv-text">{data?.storage_driver ?? "—"}</span>
                {data?.local_root ? (
                  <>
                    {" "}
                    · root <span className="font-mono text-itv-text">{data.local_root}</span>
                  </>
                ) : null}
                <span className="block text-itv-faint">Set by server environment; not editable here.</span>
              </div>
              <ErrorLine>{err}</ErrorLine>
              {perms.isAdmin ? (
                <div className="flex items-center gap-3">
                  <Button type="submit" size="sm" isLoading={busy}>
                    Save settings
                  </Button>
                  {saved ? <span className="text-xs text-itv-success">Saved.</span> : null}
                </div>
              ) : null}
            </form>
          </Section>

          {perms.isAdmin ? <RolesSection /> : null}
        </div>
      )}
    </div>
  );
}

function RolesSection() {
  const { data, error, mutate } = useSWR<Roles>(`${FACTORY_API}/roles`, swrFetcher);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("acquisition_manager");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const grant = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      await api.post(`${FACTORY_API}/roles`, { email: email.trim(), role });
      setEmail("");
      void mutate();
    } catch (e2) {
      setErr(errMsg(e2));
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (userId: string, r: string, who: string) => {
    if (!confirm(`Revoke ${humanize(r)} from ${who}?`)) return;
    try {
      await api.delete(`${FACTORY_API}/roles/${userId}/${r}`);
      void mutate();
    } catch (e2) {
      setErr(errMsg(e2));
    }
  };

  return (
    <Section title="Factory roles">
      <p className="mb-3 text-xs text-itv-muted">
        Platform super admins hold every factory role. Other staff can read; writes need a grant here.
      </p>
      <form onSubmit={grant} className="mb-4 flex flex-wrap items-end gap-2">
        <label className="min-w-[200px] flex-1">
          <span className={labelCls}>User email</span>
          <input className={fieldCls} type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label>
          <span className={labelCls}>Role</span>
          <select className={fieldCls} value={role} onChange={(e) => setRole(e.target.value)}>
            {(data?.roles ?? []).map((r) => (
              <option key={r} value={r}>
                {humanize(r)}
              </option>
            ))}
          </select>
        </label>
        <Button type="submit" size="sm" isLoading={busy}>
          Grant
        </Button>
      </form>
      {error ? <ErrorLine>{errMsg(error)}</ErrorLine> : null}
      <ErrorLine>{err}</ErrorLine>
      <table className="mt-2 w-full text-sm">
        <thead className="text-left text-[11px] uppercase tracking-wide text-itv-muted">
          <tr>
            <th className="pb-2 font-medium">User</th>
            <th className="pb-2 font-medium">Role</th>
            <th className="pb-2 font-medium">Granted</th>
            <th className="pb-2" />
          </tr>
        </thead>
        <tbody className="divide-y divide-itv-border">
          {(data?.grants ?? []).map((g) => (
            <tr key={`${g.user_id}-${g.role}`}>
              <td className="py-1.5">
                <p>{g.email}</p>
                {g.username ? <p className="text-xs text-itv-muted">{g.username}</p> : null}
              </td>
              <td className="py-1.5">{humanize(g.role)}</td>
              <td className="py-1.5 text-xs text-itv-muted">{formatDate(g.granted_at)}</td>
              <td className="py-1.5 text-right">
                <Button size="sm" variant="ghost" onClick={() => void revoke(g.user_id, g.role, g.email)}>
                  Revoke
                </Button>
              </td>
            </tr>
          ))}
          {data && !data.grants.length && (
            <tr>
              <td colSpan={4} className="py-3 text-itv-muted">
                No grants yet.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </Section>
  );
}
