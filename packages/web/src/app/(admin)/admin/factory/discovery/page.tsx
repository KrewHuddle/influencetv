"use client";
import { useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import useSWR from "swr";
import { AlertTriangle, Play, Search, Trash2 } from "lucide-react";
import { api, apiPost, swrFetcher } from "@/lib/api";
import { Badge, Button, Modal, Spinner } from "@/components/ui";
import { ErrorLine, ExtLink, PageHeader, Thumb } from "@/components/factory/FactoryUI";
import {
  ASSET_KINDS,
  FACTORY_API,
  KIND_LABELS,
  errMsg,
  fieldCls,
  formatBytes,
  formatDuration,
  labelCls,
  licenseBadge,
  rightsLabel,
  sortFiles,
  useFactoryMe,
  type FactorySource,
  type LicenseInfo,
  type SourceFile,
} from "@/lib/factory";

interface SavedSearch {
  id: string;
  name: string;
  source_slug: string;
  source_name: string;
  query: string;
  collection: string | null;
  category: string | null;
  is_preset: boolean;
  last_run_at: string | null;
  last_result_count: number | null;
}

interface DiscoveryResult {
  sourceIdentifier: string;
  sourceUrl: string;
  title: string;
  description: string | null;
  year: number | null;
  creators: string[];
  collections: string[];
  runtimeSeconds: number | null;
  thumbnailUrl: string | null;
  licenseUrl: string | null;
  rights: string | null;
  popularity: number | null;
  license: LicenseInfo;
  rank: number;
  library: { assetId: string; status: string; rights: string } | null;
}

interface SearchPage {
  total: number;
  page: number;
  rows: number;
  source: { slug: string; name: string };
  results: DiscoveryResult[];
}

interface ItemDetail extends Omit<DiscoveryResult, "rank" | "library"> {
  files: SourceFile[];
  assetId: string | null;
}

type Sort = "relevance" | "downloads" | "year_asc" | "year_desc";
interface SearchParams {
  source: string;
  q: string;
  collection: string;
  yearFrom: string;
  yearTo: string;
  sort: Sort;
}

const ROWS = 25;

export default function DiscoveryPage() {
  const perms = useFactoryMe();
  const { data: sources } = useSWR<FactorySource[]>(`${FACTORY_API}/sources`, swrFetcher);
  const { data: saved, mutate: mutateSaved } = useSWR<SavedSearch[]>(`${FACTORY_API}/discovery/searches`, swrFetcher);
  const usable = (sources ?? []).filter((s) => s.has_adapter && s.status !== "disabled");

  const [form, setForm] = useState<SearchParams>({
    source: "internet-archive",
    q: "",
    collection: "",
    yearFrom: "",
    yearTo: "",
    sort: "relevance",
  });
  // What is currently shown: a free search, or a saved search run.
  const [mode, setMode] = useState<{ kind: "search"; params: SearchParams } | { kind: "saved"; search: SavedSearch } | null>(null);
  const [page, setPage] = useState(1);
  const [openItem, setOpenItem] = useState<{ source: string; id: string } | null>(null);
  const [saveOpen, setSaveOpen] = useState(false);

  const searchKey = useMemo(() => {
    if (!mode) return null;
    if (mode.kind === "saved") return ["run", mode.search.id, page] as const;
    const p = mode.params;
    const qs = new URLSearchParams({ source: p.source, q: p.q.trim() || "*", page: String(page), rows: String(ROWS), sort: p.sort });
    if (p.collection.trim()) qs.set("collection", p.collection.trim());
    if (p.yearFrom) qs.set("yearFrom", p.yearFrom);
    if (p.yearTo) qs.set("yearTo", p.yearTo);
    return ["search", `${FACTORY_API}/discovery/search?${qs.toString()}`] as const;
  }, [mode, page]);

  const { data: results, error, isLoading, mutate: mutateResults } = useSWR<SearchPage>(
    searchKey,
    (key: readonly [string, string, number?]) =>
      key[0] === "run"
        ? apiPost<SearchPage>(`${FACTORY_API}/discovery/searches/${key[1]}/run?page=${key[2]}`)
        : swrFetcher<SearchPage>(key[1]),
    { revalidateOnFocus: false, shouldRetryOnError: false, keepPreviousData: true }
  );

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setPage(1);
    setMode({ kind: "search", params: { ...form } });
  };

  const runSaved = (s: SavedSearch) => {
    setPage(1);
    setForm((f) => ({ ...f, source: s.source_slug, q: s.query === "*" ? "" : s.query, collection: s.collection ?? "" }));
    setMode({ kind: "saved", search: s });
    // last_run_at updates server-side
    setTimeout(() => void mutateSaved(), 1500);
  };

  const deleteSaved = async (s: SavedSearch) => {
    if (!confirm(`Delete saved search “${s.name}”?`)) return;
    try {
      await api.delete(`${FACTORY_API}/discovery/searches/${s.id}`);
      void mutateSaved();
    } catch (e) {
      alert(errMsg(e));
    }
  };

  const grouped = useMemo(() => {
    const m = new Map<string, SavedSearch[]>();
    for (const s of saved ?? []) {
      const k = s.category || "Uncategorized";
      m.set(k, [...(m.get(k) ?? []), s]);
    }
    return [...m.entries()];
  }, [saved]);

  const totalPages = results ? Math.max(1, Math.ceil(results.total / (results.rows || ROWS))) : 1;
  const resultSource = results?.source.slug ?? (mode?.kind === "saved" ? mode.search.source_slug : form.source);

  return (
    <div className="px-6 py-6">
      <PageHeader
        title="Content Discovery"
        subtitle="Search public sources for candidate programming. Nothing is downloaded from this page."
      />

      <div className="mb-4 flex items-start gap-2 rounded-md border border-itv-warn bg-itv-warn-dim px-3 py-2 text-sm text-itv-warn">
        <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden />
        <span>Discovery results are unverified candidates. Every work, episode and edition needs its own rights review.</span>
      </div>

      <div className="flex flex-col gap-5 lg:flex-row">
        {/* saved searches */}
        <aside className="w-full shrink-0 lg:w-64">
          <div className="rounded-lg border border-itv-border bg-itv-surface">
            <div className="border-b border-itv-border px-3 py-2.5 text-xs font-semibold uppercase tracking-wider text-itv-muted">
              Saved searches
            </div>
            <div className="max-h-[70vh] overflow-y-auto p-2">
              {!saved && <Spinner className="m-2" />}
              {grouped.map(([cat, items]) => (
                <div key={cat} className="mb-3">
                  <p className="px-1 pb-1 text-[10px] uppercase tracking-wider text-itv-faint">{cat}</p>
                  {items.map((s) => {
                    const active = mode?.kind === "saved" && mode.search.id === s.id;
                    return (
                      <div
                        key={s.id}
                        className={`group flex items-center gap-1 rounded px-1.5 py-1.5 ${active ? "bg-itv-surface2" : "hover:bg-itv-surface2"}`}
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm">{s.name}</p>
                          <p className="truncate text-[11px] text-itv-muted">
                            {s.source_name}
                            {s.last_run_at ? ` · ${s.last_result_count ?? 0} results` : " · never run"}
                          </p>
                        </div>
                        {!s.is_preset && perms.canAcquire ? (
                          <button
                            onClick={() => void deleteSaved(s)}
                            aria-label={`Delete ${s.name}`}
                            className="p-1 text-itv-faint opacity-0 hover:text-itv-live group-hover:opacity-100"
                          >
                            <Trash2 size={13} />
                          </button>
                        ) : null}
                        <Button size="sm" variant="subtle" onClick={() => runSaved(s)} aria-label={`Run ${s.name}`} className="px-2">
                          <Play size={12} /> Run
                        </Button>
                      </div>
                    );
                  })}
                </div>
              ))}
              {saved && !saved.length && <p className="p-2 text-sm text-itv-muted">No saved searches.</p>}
            </div>
          </div>
        </aside>

        <div className="min-w-0 flex-1">
          {/* search bar */}
          <form onSubmit={submit} className="grid grid-cols-2 gap-2 rounded-lg border border-itv-border bg-itv-surface p-3 md:grid-cols-12">
            <label className="col-span-2 md:col-span-2">
              <span className={labelCls}>Source</span>
              <select className={fieldCls} value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })}>
                {usable.map((s) => (
                  <option key={s.slug} value={s.slug}>
                    {s.name}
                  </option>
                ))}
                {!usable.length && <option value={form.source}>{form.source}</option>}
              </select>
            </label>
            <label className="col-span-2 md:col-span-4">
              <span className={labelCls}>Query</span>
              <input className={fieldCls} value={form.q} placeholder="title, subject, keyword" onChange={(e) => setForm({ ...form, q: e.target.value })} />
            </label>
            <label className="col-span-2 md:col-span-2">
              <span className={labelCls}>Collection</span>
              <input className={fieldCls} value={form.collection} placeholder="e.g. feature_films" onChange={(e) => setForm({ ...form, collection: e.target.value })} />
            </label>
            <label className="md:col-span-1">
              <span className={labelCls}>Year from</span>
              <input className={fieldCls} type="number" min={1870} max={2100} value={form.yearFrom} onChange={(e) => setForm({ ...form, yearFrom: e.target.value })} />
            </label>
            <label className="md:col-span-1">
              <span className={labelCls}>Year to</span>
              <input className={fieldCls} type="number" min={1870} max={2100} value={form.yearTo} onChange={(e) => setForm({ ...form, yearTo: e.target.value })} />
            </label>
            <label className="md:col-span-2">
              <span className={labelCls}>Sort</span>
              <select className={fieldCls} value={form.sort} onChange={(e) => setForm({ ...form, sort: e.target.value as Sort })}>
                <option value="relevance">Relevance</option>
                <option value="downloads">Most downloaded</option>
                <option value="year_asc">Oldest first</option>
                <option value="year_desc">Newest first</option>
              </select>
            </label>
            <div className="col-span-2 flex items-center gap-2 md:col-span-12">
              <Button type="submit" size="sm">
                <Search size={14} /> Search
              </Button>
              {perms.canAcquire ? (
                <Button type="button" size="sm" variant="ghost" onClick={() => setSaveOpen(true)}>
                  Save this search
                </Button>
              ) : null}
              {results ? (
                <span className="ml-auto text-xs text-itv-muted">
                  {results.total.toLocaleString()} results from {results.source.name}
                  {mode?.kind === "saved" ? ` · saved search “${mode.search.name}”` : ""}
                </span>
              ) : null}
            </div>
          </form>

          <div className="mt-4">
            {error ? <ErrorLine>{errMsg(error)}</ErrorLine> : null}
            {!mode && <p className="py-10 text-center text-sm text-itv-muted">Run a saved search or enter a query to find candidates.</p>}
            {mode && isLoading && !results && (
              <div className="grid place-items-center py-16">
                <Spinner />
              </div>
            )}
            {results && (
              <div className="overflow-x-auto rounded-lg border border-itv-border">
                <table className="w-full min-w-[820px] text-sm">
                  <thead className="bg-itv-surface text-left text-[11px] uppercase tracking-wide text-itv-muted">
                    <tr>
                      <th className="px-3 py-2 font-medium">Title</th>
                      <th className="px-3 py-2 font-medium">Year</th>
                      <th className="px-3 py-2 font-medium">Runtime</th>
                      <th className="px-3 py-2 font-medium">License (source)</th>
                      <th className="px-3 py-2 text-right font-medium">Rank</th>
                      <th className="px-3 py-2 font-medium">Library</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-itv-border">
                    {results.results.map((r) => {
                      const lb = licenseBadge(r.license?.licenseClass, r.license?.label);
                      return (
                        <tr
                          key={r.sourceIdentifier}
                          className="cursor-pointer hover:bg-itv-surface2"
                          onClick={() => setOpenItem({ source: resultSource, id: r.sourceIdentifier })}
                        >
                          <td className="px-3 py-2">
                            <div className="flex items-center gap-3">
                              <Thumb src={r.thumbnailUrl} alt="" className="h-[54px] w-24" />
                              <div className="min-w-0">
                                <p className="line-clamp-2 font-medium">{r.title}</p>
                                <p className="truncate text-xs text-itv-muted">
                                  {results.source.name}
                                  {r.creators?.length ? ` · ${r.creators.slice(0, 2).join(", ")}` : ""}
                                </p>
                              </div>
                            </div>
                          </td>
                          <td className="px-3 py-2 tabular-nums">{r.year ?? "—"}</td>
                          <td className="px-3 py-2 tabular-nums">{formatDuration(r.runtimeSeconds)}</td>
                          <td className="px-3 py-2">
                            <Badge tone={lb.tone}>{lb.text}</Badge>
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">{r.rank}</td>
                          <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
                            {r.library ? (
                              <Link href={`/admin/factory/library/${r.library.assetId}`} className="inline-flex flex-col gap-1">
                                <Badge tone="accent">In library</Badge>
                                <span className="text-[11px] text-itv-muted">{rightsLabel(r.library.rights)}</span>
                              </Link>
                            ) : (
                              <span className="text-xs text-itv-faint">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                    {!results.results.length && (
                      <tr>
                        <td colSpan={6} className="px-3 py-8 text-center text-itv-muted">
                          No results.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
            {results && totalPages > 1 && (
              <div className="mt-3 flex items-center justify-end gap-2 text-sm">
                <Button size="sm" variant="ghost" disabled={page <= 1 || isLoading} onClick={() => setPage((p) => p - 1)}>
                  Previous
                </Button>
                <span className="tabular-nums text-itv-muted">
                  Page {page} of {totalPages.toLocaleString()}
                </span>
                <Button size="sm" variant="ghost" disabled={page >= totalPages || isLoading} onClick={() => setPage((p) => p + 1)}>
                  Next
                </Button>
              </div>
            )}
          </div>
        </div>
      </div>

      {openItem && (
        <ItemDrawer
          source={openItem.source}
          id={openItem.id}
          canAcquire={perms.canAcquire}
          onClose={() => setOpenItem(null)}
          onImported={() => void mutateResults()}
        />
      )}
      <SaveSearchModal
        open={saveOpen}
        onOpenChange={setSaveOpen}
        params={form}
        onSaved={() => {
          setSaveOpen(false);
          void mutateSaved();
        }}
      />
    </div>
  );
}

function SaveSearchModal({
  open,
  onOpenChange,
  params,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  params: SearchParams;
  onSaved: () => void;
}) {
  const [name, setName] = useState("");
  const [category, setCategory] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      await api.post(`${FACTORY_API}/discovery/searches`, {
        name: name.trim(),
        source_slug: params.source,
        query: params.q.trim() || "*",
        collection: params.collection.trim() || undefined,
        category: category.trim() || undefined,
      });
      setName("");
      setCategory("");
      onSaved();
    } catch (e2) {
      setErr(errMsg(e2));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={open} onOpenChange={onOpenChange} title="Save search">
      <form onSubmit={save} className="space-y-3">
        <p className="text-xs text-itv-muted">
          Source <span className="text-itv-text">{params.source}</span> · query <span className="text-itv-text">{params.q || "*"}</span>
          {params.collection ? (
            <>
              {" "}
              · collection <span className="text-itv-text">{params.collection}</span>
            </>
          ) : null}
        </p>
        <label className="block">
          <span className={labelCls}>Name</span>
          <input className={fieldCls} required minLength={2} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="block">
          <span className={labelCls}>Category (optional)</span>
          <input className={fieldCls} value={category} onChange={(e) => setCategory(e.target.value)} placeholder="e.g. Westerns" />
        </label>
        <ErrorLine>{err}</ErrorLine>
        <div className="flex justify-end">
          <Button type="submit" size="sm" isLoading={busy}>
            Save
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function ItemDrawer({
  source,
  id,
  canAcquire,
  onClose,
  onImported,
}: {
  source: string;
  id: string;
  canAcquire: boolean;
  onClose: () => void;
  onImported: () => void;
}) {
  const { data, error, isLoading, mutate } = useSWR<ItemDetail>(
    `${FACTORY_API}/discovery/item?source=${encodeURIComponent(source)}&id=${encodeURIComponent(id)}`,
    swrFetcher,
    { revalidateOnFocus: false, shouldRetryOnError: false }
  );
  const [kind, setKind] = useState<string>("movie");
  const [category, setCategory] = useState("");
  const [series, setSeries] = useState("");
  const [season, setSeason] = useState("");
  const [episode, setEpisode] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [importedId, setImportedId] = useState<string | null>(null);

  const lb = data ? licenseBadge(data.license?.licenseClass, data.license?.label) : null;
  const assetId = importedId ?? data?.assetId ?? null;

  const importIt = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      const num = (v: string) => (v.trim() === "" ? undefined : Number(v));
      const res = await apiPost<{ assetId: string }>(`${FACTORY_API}/assets/import`, {
        source,
        identifier: id,
        kind,
        category: category.trim() || undefined,
        ...(kind === "tv_episode"
          ? { seriesTitle: series.trim() || undefined, seasonNumber: num(season), episodeNumber: num(episode) }
          : {}),
      });
      setImportedId(res.assetId);
      onImported();
      void mutate();
    } catch (e2) {
      setErr(errMsg(e2));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={data?.title ?? "Item detail"} className="max-w-4xl">
      {isLoading && (
        <div className="grid place-items-center py-12">
          <Spinner />
        </div>
      )}
      {error ? <ErrorLine>{errMsg(error)}</ErrorLine> : null}
      {data && (
        <div className="space-y-5">
          <div className="flex flex-col gap-4 sm:flex-row">
            <Thumb src={data.thumbnailUrl} alt="" className="aspect-video w-full sm:w-64" />
            <div className="min-w-0 flex-1 space-y-2 text-sm">
              <div className="flex flex-wrap gap-2">
                {lb ? <Badge tone={lb.tone}>{lb.text}</Badge> : null}
                {assetId ? <Badge tone="accent">In library</Badge> : null}
              </div>
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                <dt className="text-itv-muted">Identifier</dt>
                <dd className="break-all">{data.sourceIdentifier}</dd>
                <dt className="text-itv-muted">Year</dt>
                <dd>{data.year ?? "—"}</dd>
                <dt className="text-itv-muted">Runtime</dt>
                <dd>{formatDuration(data.runtimeSeconds)}</dd>
                <dt className="text-itv-muted">Creators</dt>
                <dd>{data.creators?.join(", ") || "—"}</dd>
                <dt className="text-itv-muted">Collections</dt>
                <dd className="break-words">{data.collections?.join(", ") || "—"}</dd>
                <dt className="text-itv-muted">Rights text</dt>
                <dd className="break-words">{data.rights || "—"}</dd>
                <dt className="text-itv-muted">License URL</dt>
                <dd className="break-all">{data.licenseUrl ? <ExtLink href={data.licenseUrl}>{data.licenseUrl}</ExtLink> : "—"}</dd>
              </dl>
              <ExtLink href={data.sourceUrl} className="inline-block text-xs">
                Open source page ↗
              </ExtLink>
            </div>
          </div>

          {data.license?.concerns?.length ? (
            <div className="rounded-md border border-itv-warn bg-itv-warn-dim p-3 text-sm text-itv-warn">
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide">License concerns</p>
              <ul className="list-disc space-y-0.5 pl-5">
                {data.license.concerns.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            </div>
          ) : null}

          {data.description ? (
            <div>
              <p className={labelCls}>Description (from source)</p>
              <p className="max-h-40 overflow-y-auto whitespace-pre-line text-sm text-itv-muted">{data.description}</p>
            </div>
          ) : null}

          <div>
            <p className={labelCls}>Files</p>
            <div className="overflow-x-auto rounded border border-itv-border">
              <table className="w-full min-w-[640px] text-xs">
                <thead className="bg-itv-surface2 text-left uppercase tracking-wide text-itv-muted">
                  <tr>
                    <th className="px-2 py-1.5 font-medium">File</th>
                    <th className="px-2 py-1.5 font-medium">Format</th>
                    <th className="px-2 py-1.5 font-medium">Size</th>
                    <th className="px-2 py-1.5 font-medium">Resolution</th>
                    <th className="px-2 py-1.5 font-medium">Duration</th>
                    <th className="px-2 py-1.5 text-right font-medium">Quality</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-itv-border">
                  {sortFiles(data.files ?? []).map((f) => (
                    <tr key={f.name} className={f.isVideo ? "" : "text-itv-faint"}>
                      <td className="px-2 py-1.5">
                        <p className="break-all">
                          {f.name}
                          {f.isOriginal ? <span className="ml-1 text-[10px] uppercase text-itv-gold">original</span> : null}
                          {f.isVideo ? <span className="ml-1 text-[10px] uppercase text-itv-accent">video</span> : null}
                        </p>
                        <p className="break-all font-mono text-[10px] text-itv-faint">{f.downloadUrl}</p>
                      </td>
                      <td className="px-2 py-1.5">{f.format ?? "—"}</td>
                      <td className="px-2 py-1.5 tabular-nums">{formatBytes(f.sizeBytes)}</td>
                      <td className="px-2 py-1.5 tabular-nums">{f.width && f.height ? `${f.width}×${f.height}` : "—"}</td>
                      <td className="px-2 py-1.5 tabular-nums">{formatDuration(f.durationSeconds)}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{f.qualityScore ?? "—"}</td>
                    </tr>
                  ))}
                  {!data.files?.length && (
                    <tr>
                      <td colSpan={6} className="px-2 py-3 text-itv-muted">
                        The source lists no files.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {assetId ? (
            <div className="flex items-center justify-between rounded-md border border-itv-border bg-itv-surface2 p-3 text-sm">
              <span>This item is in the library. Downloads and rights research happen on the asset page.</span>
              <Link href={`/admin/factory/library/${assetId}`} className="font-medium text-itv-accent hover:underline">
                Open asset →
              </Link>
            </div>
          ) : canAcquire ? (
            <form onSubmit={importIt} className="space-y-3 rounded-md border border-itv-border bg-itv-surface2 p-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-itv-muted">Add to library</p>
              <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
                <label>
                  <span className={labelCls}>Kind</span>
                  <select className={fieldCls} value={kind} onChange={(e) => setKind(e.target.value)}>
                    {ASSET_KINDS.map((k) => (
                      <option key={k} value={k}>
                        {KIND_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span className={labelCls}>Category</span>
                  <input className={fieldCls} value={category} onChange={(e) => setCategory(e.target.value)} />
                </label>
                {kind === "tv_episode" && (
                  <>
                    <label>
                      <span className={labelCls}>Series title</span>
                      <input className={fieldCls} value={series} onChange={(e) => setSeries(e.target.value)} />
                    </label>
                    <label>
                      <span className={labelCls}>Season</span>
                      <input className={fieldCls} type="number" min={0} max={100} value={season} onChange={(e) => setSeason(e.target.value)} />
                    </label>
                    <label>
                      <span className={labelCls}>Episode</span>
                      <input className={fieldCls} type="number" min={0} max={1000} value={episode} onChange={(e) => setEpisode(e.target.value)} />
                    </label>
                  </>
                )}
              </div>
              <p className="text-xs text-itv-muted">
                Adding creates an asset with rights status “Discovered”. It cannot air until a reviewer approves its rights.
              </p>
              <ErrorLine>{err}</ErrorLine>
              <Button type="submit" size="sm" isLoading={busy}>
                Add to library
              </Button>
            </form>
          ) : (
            <p className="text-xs text-itv-muted">Adding to the library requires the acquisition manager role.</p>
          )}
        </div>
      )}
    </Modal>
  );
}
