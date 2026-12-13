"use client";
import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import useSWR from "swr";
import { LayoutGrid, List } from "lucide-react";
import { swrFetcher } from "@/lib/api";
import { Badge, Button, Spinner } from "@/components/ui";
import { ErrorLine, PageHeader, Thumb } from "@/components/factory/FactoryUI";
import {
  ASSET_KINDS,
  FACTORY_API,
  KIND_LABELS,
  RIGHTS_LABELS,
  RIGHTS_STATUSES,
  assetStatusTone,
  errMsg,
  fieldCls,
  formatDuration,
  humanize,
  labelCls,
  rightsLabel,
  rightsTone,
} from "@/lib/factory";

interface AssetRow {
  id: string;
  title: string;
  kind: string;
  category: string | null;
  series_title: string | null;
  season_number: number | null;
  episode_number: number | null;
  release_year: number | null;
  runtime_seconds: number | null;
  thumbnail_url: string | null;
  status: string;
  license_class: string | null;
  quality_score: number | null;
  est_micro_episodes: number | null;
  source_name: string;
  rights_status: string;
}

const LIMIT = 30;
const ASSET_STATUSES = ["discovered", "queued", "downloading", "acquired", "failed", "rejected"];

export default function LibraryPage() {
  return (
    <Suspense
      fallback={
        <div className="grid min-h-[50vh] place-items-center">
          <Spinner />
        </div>
      }
    >
      <Library />
    </Suspense>
  );
}

function episodeLabel(a: AssetRow): string | null {
  if (a.kind !== "tv_episode") return null;
  const se = [a.season_number != null ? `S${a.season_number}` : "", a.episode_number != null ? `E${a.episode_number}` : ""].join("");
  return [a.series_title, se].filter(Boolean).join(" · ") || null;
}

function Library() {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const status = sp.get("status") ?? "";
  const rights = sp.get("rights") ?? "";
  const kind = sp.get("kind") ?? "";
  const q = sp.get("q") ?? "";
  const page = Math.max(1, Number(sp.get("page") ?? 1) || 1);
  const [view, setView] = useState<"grid" | "list">("grid");
  const [qInput, setQInput] = useState(q);

  useEffect(() => setQInput(q), [q]);

  const setParam = (patch: Record<string, string>) => {
    const next = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    if (!("page" in patch)) next.delete("page");
    router.replace(`${pathname}?${next.toString()}`);
  };

  const qs = new URLSearchParams({ page: String(page), limit: String(LIMIT) });
  if (status) qs.set("status", status);
  if (rights) qs.set("rights", rights);
  if (kind) qs.set("kind", kind);
  if (q) qs.set("q", q);
  const { data, error, isLoading } = useSWR<{ items: AssetRow[]; total: number }>(
    `${FACTORY_API}/assets?${qs.toString()}`,
    swrFetcher,
    { keepPreviousData: true }
  );
  const totalPages = data ? Math.max(1, Math.ceil(data.total / LIMIT)) : 1;

  return (
    <div className="px-6 py-6">
      <PageHeader
        title="Media Library"
        subtitle={data ? `${data.total.toLocaleString()} assets` : "Every asset the factory knows about, acquired or not."}
        actions={
          <div className="flex rounded-md border border-itv-border">
            <button
              aria-label="Grid view"
              aria-pressed={view === "grid"}
              onClick={() => setView("grid")}
              className={`p-2 ${view === "grid" ? "bg-itv-surface2 text-itv-text" : "text-itv-muted"}`}
            >
              <LayoutGrid size={16} />
            </button>
            <button
              aria-label="List view"
              aria-pressed={view === "list"}
              onClick={() => setView("list")}
              className={`p-2 ${view === "list" ? "bg-itv-surface2 text-itv-text" : "text-itv-muted"}`}
            >
              <List size={16} />
            </button>
          </div>
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-2 rounded-lg border border-itv-border bg-itv-surface p-3 md:grid-cols-5">
        <form
          className="col-span-2"
          onSubmit={(e) => {
            e.preventDefault();
            setParam({ q: qInput.trim() });
          }}
        >
          <span className={labelCls}>Search</span>
          <input className={fieldCls} value={qInput} onChange={(e) => setQInput(e.target.value)} placeholder="Title, series or identifier" />
        </form>
        <label>
          <span className={labelCls}>Asset status</span>
          <select className={fieldCls} value={status} onChange={(e) => setParam({ status: e.target.value })}>
            <option value="">Any</option>
            {ASSET_STATUSES.map((s) => (
              <option key={s} value={s}>
                {humanize(s)}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className={labelCls}>Rights</span>
          <select className={fieldCls} value={rights} onChange={(e) => setParam({ rights: e.target.value })}>
            <option value="">Any</option>
            <option value="approved">Any approved</option>
            {RIGHTS_STATUSES.map((s) => (
              <option key={s} value={s}>
                {RIGHTS_LABELS[s]}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className={labelCls}>Kind</span>
          <select className={fieldCls} value={kind} onChange={(e) => setParam({ kind: e.target.value })}>
            <option value="">Any</option>
            {ASSET_KINDS.map((k) => (
              <option key={k} value={k}>
                {KIND_LABELS[k]}
              </option>
            ))}
          </select>
        </label>
      </div>

      {error ? <ErrorLine>{errMsg(error)}</ErrorLine> : null}
      {isLoading && !data && (
        <div className="grid place-items-center py-16">
          <Spinner />
        </div>
      )}

      {data && view === "grid" && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-6">
          {data.items.map((a) => (
            <Link
              key={a.id}
              href={`/admin/factory/library/${a.id}`}
              className="group overflow-hidden rounded-lg border border-itv-border bg-itv-surface hover:border-itv-accent"
            >
              <Thumb src={a.thumbnail_url} alt="" className="aspect-video w-full rounded-none" />
              <div className="space-y-1.5 p-2.5">
                <p className="line-clamp-2 text-sm font-medium group-hover:text-itv-accent">{a.title}</p>
                <p className="truncate text-[11px] text-itv-muted">
                  {[KIND_LABELS[a.kind] ?? a.kind, a.release_year, formatDuration(a.runtime_seconds), episodeLabel(a)].filter(Boolean).join(" · ")}
                </p>
                <div className="flex flex-wrap gap-1">
                  <Badge tone={assetStatusTone(a.status)}>{humanize(a.status)}</Badge>
                  <Badge tone={rightsTone(a.rights_status)}>{rightsLabel(a.rights_status)}</Badge>
                </div>
              </div>
            </Link>
          ))}
        </div>
      )}

      {data && view === "list" && (
        <div className="overflow-x-auto rounded-lg border border-itv-border">
          <table className="w-full min-w-[900px] text-sm">
            <thead className="bg-itv-surface text-left text-[11px] uppercase tracking-wide text-itv-muted">
              <tr>
                <th className="px-3 py-2 font-medium">Title</th>
                <th className="px-3 py-2 font-medium">Kind</th>
                <th className="px-3 py-2 font-medium">Year</th>
                <th className="px-3 py-2 font-medium">Runtime</th>
                <th className="px-3 py-2 font-medium">Source</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium">Rights</th>
                <th className="px-3 py-2 text-right font-medium">Quality</th>
                <th className="px-3 py-2 text-right font-medium">Est. micro-eps</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-itv-border">
              {data.items.map((a) => (
                <tr key={a.id} className="hover:bg-itv-surface2">
                  <td className="px-3 py-2">
                    <Link href={`/admin/factory/library/${a.id}`} className="flex items-center gap-3">
                      <Thumb src={a.thumbnail_url} alt="" className="h-[45px] w-20" />
                      <div className="min-w-0">
                        <p className="line-clamp-1 font-medium hover:text-itv-accent">{a.title}</p>
                        {episodeLabel(a) ? <p className="text-xs text-itv-muted">{episodeLabel(a)}</p> : null}
                        {a.category ? <p className="text-xs text-itv-faint">{a.category}</p> : null}
                      </div>
                    </Link>
                  </td>
                  <td className="px-3 py-2">{KIND_LABELS[a.kind] ?? a.kind}</td>
                  <td className="px-3 py-2 tabular-nums">{a.release_year ?? "—"}</td>
                  <td className="px-3 py-2 tabular-nums">{formatDuration(a.runtime_seconds)}</td>
                  <td className="px-3 py-2 text-itv-muted">{a.source_name}</td>
                  <td className="px-3 py-2">
                    <Badge tone={assetStatusTone(a.status)}>{humanize(a.status)}</Badge>
                  </td>
                  <td className="px-3 py-2">
                    <Badge tone={rightsTone(a.rights_status)}>{rightsLabel(a.rights_status)}</Badge>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{a.quality_score ?? "—"}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{a.est_micro_episodes ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {data && !data.items.length && (
        <p className="py-10 text-center text-sm text-itv-muted">
          No assets match. Add candidates from{" "}
          <Link href="/admin/factory/discovery" className="text-itv-accent hover:underline">
            Content Discovery
          </Link>
          .
        </p>
      )}

      {data && totalPages > 1 && (
        <div className="mt-4 flex items-center justify-end gap-2 text-sm">
          <Button size="sm" variant="ghost" disabled={page <= 1} onClick={() => setParam({ page: String(page - 1) })}>
            Previous
          </Button>
          <span className="tabular-nums text-itv-muted">
            Page {page} of {totalPages}
          </span>
          <Button size="sm" variant="ghost" disabled={page >= totalPages} onClick={() => setParam({ page: String(page + 1) })}>
            Next
          </Button>
        </div>
      )}
    </div>
  );
}
