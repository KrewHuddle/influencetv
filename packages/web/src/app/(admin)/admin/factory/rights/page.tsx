"use client";
import { Suspense } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import useSWR from "swr";
import { swrFetcher } from "@/lib/api";
import { Badge, Spinner, Tabs } from "@/components/ui";
import { ErrorLine, PageHeader, Thumb } from "@/components/factory/FactoryUI";
import {
  FACTORY_API,
  KIND_LABELS,
  RIGHTS_LABELS,
  RIGHTS_STATUSES,
  errMsg,
  formatDate,
  humanize,
  rightsLabel,
  rightsTone,
} from "@/lib/factory";

interface QueueRow {
  id: string;
  title: string;
  kind: string;
  release_year: number | null;
  thumbnail_url: string | null;
  source_name: string;
  rights_status: string;
  license_class: string | null;
  evidence_count: number;
  updated_at: string;
}

const TAB_LABELS: Record<string, string> = {
  ...RIGHTS_LABELS,
  approved_public_domain: "Approved PD",
  approved_commercial_license: "Approved license",
  approved_with_restrictions: "Approved w/ restrictions",
};

export default function RightsPage() {
  return (
    <Suspense
      fallback={
        <div className="grid min-h-[50vh] place-items-center">
          <Spinner />
        </div>
      }
    >
      <RightsQueue />
    </Suspense>
  );
}

function RightsQueue() {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const raw = sp.get("status") ?? "pending_review";
  const status = (RIGHTS_STATUSES as readonly string[]).includes(raw) ? raw : "pending_review";
  const { data, error, isLoading } = useSWR<QueueRow[]>(`${FACTORY_API}/rights/queue?status=${status}`, swrFetcher, {
    refreshInterval: 15000,
  });

  return (
    <div className="px-6 py-6">
      <PageHeader
        title="Copyright & Rights"
        subtitle="Nothing airs until a copyright reviewer approves it. Source license claims and AI summaries never count as evidence."
      />
      <div className="mb-4 overflow-x-auto">
        <Tabs
          items={RIGHTS_STATUSES.map((s) => ({ value: s, label: TAB_LABELS[s] ?? s }))}
          value={status}
          onChange={(v) => router.replace(`${pathname}?status=${v}`)}
        />
      </div>
      {error ? <ErrorLine>{errMsg(error)}</ErrorLine> : null}
      {isLoading && !data ? (
        <div className="grid place-items-center py-16">
          <Spinner />
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-itv-border">
          <table className="w-full min-w-[820px] text-sm">
            <thead className="bg-itv-surface text-left text-[11px] uppercase tracking-wide text-itv-muted">
              <tr>
                <th className="px-3 py-2 font-medium">Title</th>
                <th className="px-3 py-2 font-medium">Kind</th>
                <th className="px-3 py-2 font-medium">Year</th>
                <th className="px-3 py-2 font-medium">Source</th>
                <th className="px-3 py-2 font-medium">Source license</th>
                <th className="px-3 py-2 text-right font-medium">Evidence</th>
                <th className="px-3 py-2 font-medium">Rights</th>
                <th className="px-3 py-2 font-medium">Updated</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-itv-border">
              {(data ?? []).map((r) => (
                <tr key={r.id} className="hover:bg-itv-surface2">
                  <td className="px-3 py-2">
                    <Link href={`/admin/factory/library/${r.id}`} className="flex items-center gap-3">
                      <Thumb src={r.thumbnail_url} alt="" className="h-[45px] w-20" />
                      <span className="line-clamp-2 font-medium hover:text-itv-accent">{r.title}</span>
                    </Link>
                  </td>
                  <td className="px-3 py-2">{KIND_LABELS[r.kind] ?? r.kind}</td>
                  <td className="px-3 py-2 tabular-nums">{r.release_year ?? "—"}</td>
                  <td className="px-3 py-2 text-itv-muted">{r.source_name}</td>
                  <td className="px-3 py-2 text-xs text-itv-muted">{humanize(r.license_class)}</td>
                  <td className={`px-3 py-2 text-right tabular-nums ${r.evidence_count ? "" : "text-itv-warn"}`}>{r.evidence_count}</td>
                  <td className="px-3 py-2">
                    <Badge tone={rightsTone(r.rights_status)}>{rightsLabel(r.rights_status)}</Badge>
                  </td>
                  <td className="px-3 py-2 text-xs text-itv-muted">{formatDate(r.updated_at, true)}</td>
                </tr>
              ))}
              {data && !data.length && (
                <tr>
                  <td colSpan={8} className="px-3 py-10 text-center text-itv-muted">
                    Nothing in “{rightsLabel(status)}”.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
