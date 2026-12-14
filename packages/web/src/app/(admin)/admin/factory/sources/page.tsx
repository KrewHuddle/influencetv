"use client";
import { useState, type FormEvent } from "react";
import useSWR from "swr";
import { api, apiPost, swrFetcher } from "@/lib/api";
import { Badge, Button, Modal, Spinner } from "@/components/ui";
import { ErrorLine, ExtLink, PageHeader } from "@/components/factory/FactoryUI";
import {
  FACTORY_API,
  errMsg,
  fieldCls,
  formatDate,
  humanize,
  labelCls,
  useFactoryMe,
  type FactorySource,
} from "@/lib/factory";

function modeBadge(s: FactorySource) {
  if (s.status === "planned" || (!s.has_adapter && !s.manual_import)) return <Badge tone="warn">Planned</Badge>;
  if (s.has_adapter && s.automated_download) return <Badge tone="accent">Automated</Badge>;
  return <Badge tone="neutral">Manual import only</Badge>;
}

export default function SourcesPage() {
  const perms = useFactoryMe();
  const { data, error, isLoading, mutate } = useSWR<FactorySource[]>(`${FACTORY_API}/sources`, swrFetcher);
  const [addOpen, setAddOpen] = useState(false);

  return (
    <div className="px-6 py-6">
      <PageHeader
        title="Content Sources"
        subtitle="Registry of the archives the factory may search and download from. Downloads are restricted to each source's allowed hosts."
        actions={
          perms.isAdmin ? (
            <Button size="sm" onClick={() => setAddOpen(true)}>
              Add source
            </Button>
          ) : null
        }
      />
      {error ? <ErrorLine>{errMsg(error)}</ErrorLine> : null}
      {isLoading && !data && (
        <div className="grid place-items-center py-16">
          <Spinner />
        </div>
      )}
      <div className="space-y-3">
        {(data ?? []).map((s) => (
          <SourceCard key={s.slug} source={s} canTest={perms.canAcquire} canEdit={perms.isAdmin} onChanged={() => void mutate()} />
        ))}
      </div>
      {perms.isAdmin && (
        <AddSourceModal
          open={addOpen}
          onOpenChange={setAddOpen}
          onSaved={() => {
            setAddOpen(false);
            void mutate();
          }}
        />
      )}
    </div>
  );
}

function SourceCard({
  source: s,
  canTest,
  canEdit,
  onChanged,
}: {
  source: FactorySource;
  canTest: boolean;
  canEdit: boolean;
  onChanged: () => void;
}) {
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<{ ok: boolean; detail: string; ms?: number } | null>(null);
  const [toggling, setToggling] = useState(false);
  const [err, setErr] = useState("");
  const [showErrors, setShowErrors] = useState(false);

  const runTest = async () => {
    setTesting(true);
    setTest(null);
    setErr("");
    try {
      setTest(await apiPost<{ ok: boolean; detail: string; ms?: number }>(`${FACTORY_API}/sources/${s.slug}/test`));
      onChanged();
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setTesting(false);
    }
  };

  const toggle = async () => {
    const next = s.status === "disabled" ? "active" : "disabled";
    if (next === "disabled" && !confirm(`Disable ${s.name}? Searches and downloads from it will stop.`)) return;
    setToggling(true);
    setErr("");
    try {
      await api.patch(`${FACTORY_API}/sources/${s.slug}`, { status: next });
      onChanged();
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setToggling(false);
    }
  };

  const errors = s.error_history ?? [];
  return (
    <div className="rounded-lg border border-itv-border bg-itv-surface p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-display text-lg">{s.name}</h2>
            {modeBadge(s)}
            <Badge tone={s.status === "active" ? "success" : s.status === "disabled" ? "live" : "warn"}>{humanize(s.status)}</Badge>
            {s.auth_required ? <Badge tone="gold">Auth required</Badge> : null}
          </div>
          <p className="mt-0.5 text-xs text-itv-muted">
            <span className="font-mono">{s.slug}</span> · adapter {s.adapter}
            {s.has_adapter ? "" : " (not implemented)"} · <ExtLink href={s.base_url}>{s.base_url}</ExtLink>
            {s.documentation_url ? (
              <>
                {" "}
                · <ExtLink href={s.documentation_url}>docs</ExtLink>
              </>
            ) : null}
          </p>
        </div>
        <div className="flex gap-2">
          {canTest && s.has_adapter ? (
            <Button size="sm" variant="subtle" isLoading={testing} onClick={() => void runTest()}>
              Test connection
            </Button>
          ) : null}
          {canEdit && s.status !== "planned" ? (
            <Button size="sm" variant="ghost" isLoading={toggling} onClick={() => void toggle()}>
              {s.status === "disabled" ? "Enable" : "Disable"}
            </Button>
          ) : null}
        </div>
      </div>

      <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2 text-xs md:grid-cols-4">
        <div>
          <dt className="text-itv-muted">Reliability</dt>
          <dd className="tabular-nums">{s.reliability_score}/100</dd>
        </div>
        <div>
          <dt className="text-itv-muted">Rate limit</dt>
          <dd className="tabular-nums">{s.rate_limit_per_minute}/min</dd>
        </div>
        <div>
          <dt className="text-itv-muted">Last connection</dt>
          <dd>{formatDate(s.last_successful_connection, true)}</dd>
        </div>
        <div>
          <dt className="text-itv-muted">Last discovery run</dt>
          <dd>{formatDate(s.last_discovery_run, true)}</dd>
        </div>
        <div className="col-span-2">
          <dt className="text-itv-muted">Allowed hosts</dt>
          <dd className="break-words font-mono">{s.allowed_hosts?.length ? s.allowed_hosts.join(", ") : "—"}</dd>
        </div>
        <div className="col-span-2">
          <dt className="text-itv-muted">API key ref</dt>
          <dd className="font-mono">{s.api_key_ref ?? "—"}</dd>
        </div>
      </dl>
      {s.notes ? <p className="mt-3 whitespace-pre-line text-xs text-itv-muted">{s.notes}</p> : null}

      {test ? (
        <p className={`mt-3 text-xs ${test.ok ? "text-itv-success" : "text-itv-live"}`}>
          {test.ok ? "Connected" : "Failed"}
          {test.ms !== undefined ? ` in ${test.ms} ms` : ""}: {test.detail}
        </p>
      ) : null}
      {err ? <div className="mt-3"><ErrorLine>{err}</ErrorLine></div> : null}

      {errors.length ? (
        <div className="mt-3">
          <button onClick={() => setShowErrors((v) => !v)} className="text-xs text-itv-warn hover:underline">
            {showErrors ? "Hide" : "Show"} error history ({errors.length})
          </button>
          {showErrors && (
            <ul className="mt-2 space-y-1 rounded border border-itv-border bg-itv-bg p-2 font-mono text-[11px] text-itv-muted">
              {errors
                .slice()
                .reverse()
                .map((e, i) => (
                  <li key={`${e.at}-${i}`}>
                    <span className="text-itv-faint">{formatDate(e.at, true)}</span> {e.message}
                  </li>
                ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}

function AddSourceModal({ open, onOpenChange, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; onSaved: () => void }) {
  const empty = { slug: "", name: "", base_url: "https://", documentation_url: "", allowed_hosts: "", notes: "", rights_info_available: false, reliability_score: "50" };
  const [f, setF] = useState(empty);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setErr("");
    if (!f.base_url.startsWith("https://")) return setErr("Base URL must start with https://");
    setBusy(true);
    try {
      await api.post(`${FACTORY_API}/sources`, {
        slug: f.slug.trim(),
        name: f.name.trim(),
        base_url: f.base_url.trim(),
        documentation_url: f.documentation_url.trim() || null,
        allowed_hosts: f.allowed_hosts
          .split(",")
          .map((h) => h.trim().toLowerCase())
          .filter(Boolean),
        notes: f.notes.trim() || null,
        rights_info_available: f.rights_info_available,
        reliability_score: Math.max(0, Math.min(100, Math.round(Number(f.reliability_score) || 0))),
      });
      setF(empty);
      onSaved();
    } catch (e2) {
      setErr(errMsg(e2));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onOpenChange={onOpenChange} title="Add content source">
      <form onSubmit={save} className="space-y-3">
        <p className="text-xs text-itv-muted">
          New sources are registered as manual-import sources. Automated search and download need an adapter in the API.
        </p>
        <div className="grid grid-cols-2 gap-3">
          <label>
            <span className={labelCls}>Slug</span>
            <input className={fieldCls} required pattern="[a-z0-9-]{2,60}" value={f.slug} onChange={(e) => setF({ ...f, slug: e.target.value })} placeholder="my-archive" />
          </label>
          <label>
            <span className={labelCls}>Name</span>
            <input className={fieldCls} required minLength={2} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          </label>
        </div>
        <label className="block">
          <span className={labelCls}>Base URL (https)</span>
          <input className={fieldCls} required type="url" value={f.base_url} onChange={(e) => setF({ ...f, base_url: e.target.value })} />
        </label>
        <label className="block">
          <span className={labelCls}>Documentation URL</span>
          <input className={fieldCls} type="url" value={f.documentation_url} onChange={(e) => setF({ ...f, documentation_url: e.target.value })} />
        </label>
        <label className="block">
          <span className={labelCls}>Allowed download hosts (comma separated)</span>
          <input className={fieldCls} value={f.allowed_hosts} onChange={(e) => setF({ ...f, allowed_hosts: e.target.value })} placeholder="archive.example.org, *.cdn.example.org" />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label>
            <span className={labelCls}>Reliability (0–100)</span>
            <input className={fieldCls} type="number" min={0} max={100} value={f.reliability_score} onChange={(e) => setF({ ...f, reliability_score: e.target.value })} />
          </label>
          <label className="flex items-end gap-2 pb-2 text-sm">
            <input type="checkbox" checked={f.rights_info_available} onChange={(e) => setF({ ...f, rights_info_available: e.target.checked })} />
            Source publishes rights info
          </label>
        </div>
        <label className="block">
          <span className={labelCls}>Notes</span>
          <textarea className={fieldCls} rows={3} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        </label>
        <ErrorLine>{err}</ErrorLine>
        <div className="flex justify-end">
          <Button type="submit" size="sm" isLoading={busy}>
            Add source
          </Button>
        </div>
      </form>
    </Modal>
  );
}
