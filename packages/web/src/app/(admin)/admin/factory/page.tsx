"use client";
import Link from "next/link";
import useSWR from "swr";
import { swrFetcher } from "@/lib/api";
import { Spinner } from "@/components/ui";
import { ErrorLine, Kpi, PageHeader, Section } from "@/components/factory/FactoryUI";
import { FACTORY_API, errMsg, formatBytes, formatCents, formatHours, humanize, KIND_LABELS } from "@/lib/factory";

interface Dashboard {
  assetsByKind: Array<{ kind: string; total: number; acquired: number; hours: number }>;
  rights: Record<string, number>;
  jobs: Record<string, number>;
  queue: { active: number; waiting: number; delayed: number; failed: number } | null;
  pipeline: Record<string, number>;
  storage: {
    byRole: Array<{ role: string; driver: string; bytes: number; files: number }>;
    disk: { freeBytes: number; totalBytes: number } | null;
    driver: string;
  };
  costThisMonth: Array<{ category: string; cents: number; estimate: boolean }>;
  settings: { monthly_budget_cents?: number; storage_limit_gb?: number } & Record<string, unknown>;
  sources: Record<string, number>;
  notBuiltYet: string[];
}

const STAGES: Array<{ key: string; label: string; href: string }> = [
  { key: "discovered", label: "Discovered", href: "/admin/factory/rights?status=discovered" },
  { key: "research", label: "Research", href: "/admin/factory/rights?status=research_required" },
  { key: "pending_review", label: "Pending review", href: "/admin/factory/rights?status=pending_review" },
  { key: "approved", label: "Approved", href: "/admin/factory/library?rights=approved" },
  { key: "downloading", label: "Downloading", href: "/admin/factory/queue" },
  { key: "acquired", label: "Acquired", href: "/admin/factory/library?status=acquired" },
  { key: "ready_for_production", label: "Ready for production", href: "/admin/factory/library?status=acquired&rights=approved" },
];

const APPROVED = ["approved_public_domain", "approved_commercial_license", "approved_with_restrictions"];

export default function FactoryDashboardPage() {
  const { data, error, isLoading } = useSWR<Dashboard>(`${FACTORY_API}/dashboard`, swrFetcher, {
    refreshInterval: 5000,
    shouldRetryOnError: false,
  });

  if (isLoading && !data)
    return (
      <div className="grid min-h-[50vh] place-items-center">
        <Spinner />
      </div>
    );

  const sum = (o: Record<string, number> | undefined, keys?: string[]) =>
    Object.entries(o ?? {}).reduce((t, [k, v]) => (keys && !keys.includes(k) ? t : t + (Number(v) || 0)), 0);

  const totalAssets = (data?.assetsByKind ?? []).reduce((t, k) => t + k.total, 0);
  const acquired = (data?.assetsByKind ?? []).reduce((t, k) => t + k.acquired, 0);
  const hours = (data?.assetsByKind ?? []).reduce((t, k) => t + k.hours, 0);
  const awaiting = data?.rights?.pending_review ?? 0;
  const approved = sum(data?.rights, APPROVED);
  const rejected = sum(data?.rights, ["rejected", "expired_permission"]);
  const activeDownloads = sum(data?.jobs, ["downloading", "verifying", "processing"]);
  const failedJobs = data?.jobs?.failed ?? 0;
  const storedBytes = (data?.storage.byRole ?? []).reduce((t, r) => t + r.bytes, 0);
  const costCents = (data?.costThisMonth ?? []).reduce((t, c) => t + c.cents, 0);
  const costIsEstimate = (data?.costThisMonth ?? []).some((c) => c.estimate);
  const budget = Number(data?.settings?.monthly_budget_cents ?? 0);
  const overBudget = budget > 0 && costCents > budget;
  const pipelineMax = Math.max(1, ...STAGES.map((s) => data?.pipeline?.[s.key] ?? 0));

  return (
    <div className="px-6 py-6">
      <PageHeader
        title="Factory Dashboard"
        subtitle="Live state of discovery, rights review and acquisition. Refreshes every 5 seconds."
      />
      {error ? <ErrorLine>{errMsg(error)}</ErrorLine> : null}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Kpi label="Total assets" value={totalAssets.toLocaleString()} />
        <Kpi label="Acquired" value={acquired.toLocaleString()} tone="success" />
        <Kpi label="Hours of programming" value={formatHours(hours)} sub="acquired runtime" />
        <Kpi label="Awaiting review" value={awaiting.toLocaleString()} tone={awaiting ? "gold" : undefined} />
        <Kpi label="Rights approved" value={approved.toLocaleString()} tone="success" />
        <Kpi label="Rejected / expired" value={rejected.toLocaleString()} tone={rejected ? "live" : undefined} />
        <Kpi
          label="Active downloads"
          value={activeDownloads.toLocaleString()}
          sub={data?.queue ? `${data.queue.waiting} waiting · ${data.queue.delayed} scheduled` : "queue unavailable"}
        />
        <Kpi label="Failed jobs" value={failedJobs.toLocaleString()} tone={failedJobs ? "live" : undefined} />
        <Kpi
          label="Storage used"
          value={formatBytes(storedBytes)}
          sub={`driver: ${data?.storage.driver ?? "—"}${data?.settings?.storage_limit_gb ? ` · limit ${data.settings.storage_limit_gb} GB` : ""}`}
        />
        <Kpi
          label="Disk free"
          value={data?.storage.disk ? formatBytes(data.storage.disk.freeBytes) : "—"}
          sub={data?.storage.disk ? `of ${formatBytes(data.storage.disk.totalBytes)}` : "not local storage"}
        />
        <Kpi
          label={costIsEstimate ? "Cost this month (estimate)" : "Cost this month"}
          value={formatCents(costCents)}
          tone={overBudget ? "live" : undefined}
          sub={budget ? `budget ${formatCents(budget)}${overBudget ? " · over budget" : ""}` : "no budget set"}
        />
        <Kpi
          label="Sources"
          value={sum(data?.sources).toLocaleString()}
          sub={`${data?.sources?.active ?? 0} active · ${data?.sources?.disabled ?? 0} disabled`}
        />
      </div>

      <Section title="Pipeline" className="mt-5">
        <div className="flex items-stretch gap-1 overflow-x-auto">
          {STAGES.map((s, i) => {
            const n = data?.pipeline?.[s.key] ?? 0;
            return (
              <div key={s.key} className="flex min-w-[120px] flex-1 items-stretch">
                <Link
                  href={s.href}
                  className="flex flex-1 flex-col justify-between rounded-md border border-itv-border bg-itv-surface2 px-3 py-2.5 hover:border-itv-accent"
                >
                  <span className="text-[10px] uppercase tracking-wider text-itv-muted">{s.label}</span>
                  <span className="mt-1 font-display text-xl tabular-nums">{n.toLocaleString()}</span>
                  <span className="mt-2 h-1 w-full overflow-hidden rounded-full bg-itv-surface3">
                    <span className="block h-full bg-itv-accent" style={{ width: `${(n / pipelineMax) * 100}%` }} />
                  </span>
                </Link>
                {i < STAGES.length - 1 ? (
                  <span aria-hidden className="grid w-4 place-items-center text-itv-faint">
                    ›
                  </span>
                ) : null}
              </div>
            );
          })}
        </div>
        <p className="mt-3 text-xs text-itv-muted">
          Rejected / expired off-ramp:{" "}
          <span className="tabular-nums text-itv-live">{(data?.pipeline?.rejected ?? 0).toLocaleString()}</span>
        </p>
      </Section>

      <div className="mt-5 grid gap-5 lg:grid-cols-3">
        <Section title="Assets by kind">
          <table className="w-full text-sm">
            <thead className="text-left text-[11px] uppercase tracking-wide text-itv-muted">
              <tr>
                <th className="pb-2 font-medium">Kind</th>
                <th className="pb-2 text-right font-medium">Total</th>
                <th className="pb-2 text-right font-medium">Acquired</th>
                <th className="pb-2 text-right font-medium">Hours</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-itv-border">
              {(data?.assetsByKind ?? []).map((k) => (
                <tr key={k.kind}>
                  <td className="py-1.5">{KIND_LABELS[k.kind] ?? humanize(k.kind)}</td>
                  <td className="py-1.5 text-right tabular-nums">{k.total}</td>
                  <td className="py-1.5 text-right tabular-nums">{k.acquired}</td>
                  <td className="py-1.5 text-right tabular-nums">{k.hours.toFixed(1)}</td>
                </tr>
              ))}
              {!data?.assetsByKind?.length && (
                <tr>
                  <td colSpan={4} className="py-3 text-itv-muted">
                    No assets yet. Start in Content Discovery.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </Section>

        <Section title="Storage by role">
          <table className="w-full text-sm">
            <thead className="text-left text-[11px] uppercase tracking-wide text-itv-muted">
              <tr>
                <th className="pb-2 font-medium">Role</th>
                <th className="pb-2 font-medium">Driver</th>
                <th className="pb-2 text-right font-medium">Files</th>
                <th className="pb-2 text-right font-medium">Size</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-itv-border">
              {(data?.storage.byRole ?? []).map((r) => (
                <tr key={`${r.role}-${r.driver}`}>
                  <td className="py-1.5">{humanize(r.role)}</td>
                  <td className="py-1.5 text-itv-muted">{r.driver}</td>
                  <td className="py-1.5 text-right tabular-nums">{r.files}</td>
                  <td className="py-1.5 text-right tabular-nums">{formatBytes(r.bytes)}</td>
                </tr>
              ))}
              {!data?.storage.byRole?.length && (
                <tr>
                  <td colSpan={4} className="py-3 text-itv-muted">
                    Nothing stored yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </Section>

        <Section title="Cost this month">
          <table className="w-full text-sm">
            <tbody className="divide-y divide-itv-border">
              {(data?.costThisMonth ?? []).map((c) => (
                <tr key={c.category}>
                  <td className="py-1.5">
                    {humanize(c.category)}
                    {c.estimate ? <span className="ml-1.5 text-[10px] uppercase text-itv-warn">estimate</span> : null}
                  </td>
                  <td className="py-1.5 text-right tabular-nums">{formatCents(c.cents)}</td>
                </tr>
              ))}
              {!data?.costThisMonth?.length && (
                <tr>
                  <td className="py-3 text-itv-muted">No costs recorded this month.</td>
                </tr>
              )}
            </tbody>
          </table>
        </Section>
      </div>

      {data?.notBuiltYet?.length ? (
        <p className="mt-5 text-xs text-itv-faint">Arrives in later phases: {data.notBuiltYet.join(", ")}.</p>
      ) : null}
    </div>
  );
}
