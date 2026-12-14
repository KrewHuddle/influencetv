"use client";
import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import useSWR from "swr";
import { api, swrFetcher } from "@/lib/api";
import { Badge, Button, Modal, ProgressBar, Spinner } from "@/components/ui";
import { ErrorLine, ExtLink, PageHeader, Section, Thumb } from "@/components/factory/FactoryUI";
import {
  APPROVED_STATUSES,
  ASSET_KINDS,
  EVIDENCE_KINDS,
  FACTORY_API,
  KIND_LABELS,
  assetStatusTone,
  errBlockers,
  errMsg,
  fieldCls,
  formatBytes,
  formatDate,
  formatDuration,
  humanize,
  jobStatusTone,
  labelCls,
  rightsLabel,
  rightsTone,
  sortFiles,
  useFactoryMe,
  type SourceFile,
} from "@/lib/factory";

// ─── types ───
interface Asset {
  id: string;
  title: string;
  kind: string;
  category: string | null;
  series_title: string | null;
  season_number: number | null;
  episode_number: number | null;
  release_year: number | null;
  language: string | null;
  runtime_seconds: number | null;
  thumbnail_url: string | null;
  source_url: string | null;
  source_identifier: string | null;
  source_name: string;
  source_slug: string;
  status: string;
  license_class: string | null;
  quality_score: number | null;
  est_micro_episodes: number | null;
  description?: string | null;
}

interface StoredFile {
  id: string;
  role: string;
  source_filename: string | null;
  sha256: string | null;
  size_bytes: number | string | null;
  width: number | null;
  height: number | null;
  video_codec: string | null;
  audio_codec: string | null;
  duration_seconds: number | string | null;
  storage_driver: string;
  preview_url: string | null;
  downloaded_at: string | null;
}

type Tri = boolean | null;
interface CopyrightRecord {
  id: string;
  status: string;
  original_release_date: string | null;
  country_of_origin: string | null;
  copyright_holder: string | null;
  registration_info: string | null;
  renewal_info: string | null;
  public_domain_basis: string | null;
  license_type: string | null;
  license_url: string | null;
  source_edition: string | null;
  commercial_use: Tri;
  derivative_works: Tri;
  public_exhibition: Tri;
  streaming: Tri;
  ad_supported: Tri;
  attribution_required: Tri;
  attribution_text: string | null;
  geographic_restrictions: string | null;
  music_rights: string | null;
  underlying_work_rights: string | null;
  restoration_rights: string | null;
  artwork_rights: string | null;
  permission_expires_at: string | null;
  reviewed_at?: string | null;
  [k: string]: unknown;
}

interface Evidence {
  id: string;
  kind: string;
  title: string;
  url: string | null;
  body: string | null;
  counts_as_evidence: boolean;
  added_by_email: string | null;
  created_at: string;
}

interface Restriction {
  id: string;
  territory: string;
  allowed: boolean;
  platforms: string[];
  note: string | null;
}

interface Approval {
  id?: string;
  from_status: string | null;
  to_status: string;
  actor_kind: string | null;
  decided_by_email: string | null;
  note: string | null;
  created_at: string;
}

interface AcqJob {
  id: string;
  source_filename: string;
  status: string;
  progress_pct: number | string | null;
  bytes_downloaded: number | string | null;
  expected_size_bytes: number | string | null;
  attempts: number;
  error: string | null;
  scheduled_for: string | null;
  created_at: string;
  finished_at: string | null;
}

interface AssetDetail {
  asset: Asset;
  sourceFiles: SourceFile[];
  files: StoredFile[];
  copyright: CopyrightRecord;
  evidence: Evidence[];
  restrictions: Restriction[];
  approvals: Approval[];
  jobs: AcqJob[];
  approvalBlockers: Record<string, string[]>;
}

// Mirrors the API's allowed transitions; the server is still the authority.
const TRANSITIONS: Record<string, string[]> = {
  discovered: ["unverified", "research_required", "pending_review", "rejected"],
  unverified: ["research_required", "pending_review", "rejected"],
  research_required: ["unverified", "pending_review", "rejected"],
  pending_review: ["research_required", ...APPROVED_STATUSES, "rejected"],
  approved_public_domain: ["research_required", "rejected", "expired_permission"],
  approved_commercial_license: ["research_required", "rejected", "expired_permission"],
  approved_with_restrictions: ["research_required", "rejected", "expired_permission"],
  rejected: ["research_required"],
  expired_permission: ["research_required", "pending_review"],
};
const can = (from: string, to: string) => TRANSITIONS[from]?.includes(to) ?? false;

const RESEARCH_LINKS = [
  { label: "U.S. Copyright Office", href: "https://www.copyright.gov/" },
  { label: "Copyright public records", href: "https://publicrecords.copyright.gov/" },
  { label: "Copyright records info", href: "https://www.copyright.gov/records/" },
  { label: "Cornell public-domain guide", href: "https://guides.library.cornell.edu/copyright/publicdomain" },
  { label: "Creative Commons licenses", href: "https://creativecommons.org/share-your-work/cclicenses/" },
];

export default function AssetPage() {
  const params = useParams<{ id: string }>();
  const id = params?.id;
  const perms = useFactoryMe();
  const { data, error, isLoading, mutate } = useSWR<AssetDetail>(id ? `${FACTORY_API}/assets/${id}` : null, swrFetcher, {
    // keep live while a download is in flight
    refreshInterval: (d) => (d?.jobs?.some((j) => ["queued", "downloading", "verifying", "processing"].includes(j.status)) ? 3000 : 0),
  });
  const [editOpen, setEditOpen] = useState(false);

  if (isLoading && !data)
    return (
      <div className="grid min-h-[50vh] place-items-center">
        <Spinner />
      </div>
    );
  if (error || !data)
    return (
      <div className="px-6 py-6">
        <ErrorLine>{error ? errMsg(error) : "Asset not found"}</ErrorLine>
      </div>
    );

  const { asset, copyright } = data;
  const thumbFile = data.files.find((f) => f.role === "thumbnail" && f.preview_url);
  const thumb = thumbFile?.preview_url ?? asset.thumbnail_url;
  const refresh = () => void mutate();
  const episode =
    asset.kind === "tv_episode"
      ? [asset.series_title, `${asset.season_number != null ? `S${asset.season_number}` : ""}${asset.episode_number != null ? `E${asset.episode_number}` : ""}`]
          .filter(Boolean)
          .join(" · ")
      : null;

  return (
    <div className="px-6 py-6">
      <Link href="/admin/factory/library" className="mb-3 inline-block text-xs text-itv-muted hover:text-itv-text">
        ← Media Library
      </Link>

      {/* header */}
      <div className="mb-5 flex flex-col gap-5 rounded-lg border border-itv-border bg-itv-surface p-4 md:flex-row">
        <Thumb src={thumb} alt="" className="aspect-video w-full md:w-80" />
        <div className="min-w-0 flex-1">
          <PageHeader
            title={asset.title}
            subtitle={[KIND_LABELS[asset.kind] ?? asset.kind, episode, asset.release_year, formatDuration(asset.runtime_seconds), asset.category, asset.language]
              .filter(Boolean)
              .join(" · ")}
            actions={
              perms.canAcquire ? (
                <Button size="sm" variant="ghost" onClick={() => setEditOpen(true)}>
                  Edit metadata
                </Button>
              ) : null
            }
          />
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={assetStatusTone(asset.status)}>Asset: {humanize(asset.status)}</Badge>
            <Badge tone={rightsTone(copyright.status)}>Rights: {rightsLabel(copyright.status)}</Badge>
            {asset.license_class ? <Badge tone="neutral">Source license: {humanize(asset.license_class)} (claim)</Badge> : null}
          </div>
          <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1 text-xs md:grid-cols-4">
            <div>
              <dt className="text-itv-muted">Source</dt>
              <dd>{asset.source_name}</dd>
            </div>
            <div>
              <dt className="text-itv-muted">Identifier</dt>
              <dd className="break-all font-mono">{asset.source_identifier ?? "—"}</dd>
            </div>
            <div>
              <dt className="text-itv-muted">Quality score</dt>
              <dd className="tabular-nums">{asset.quality_score ?? "—"}</dd>
            </div>
            <div>
              <dt className="text-itv-muted">Est. micro-episodes</dt>
              <dd className="tabular-nums">{asset.est_micro_episodes ?? "—"}</dd>
            </div>
          </dl>
          {asset.source_url ? (
            <ExtLink href={asset.source_url} className="mt-3 inline-block text-xs">
              Open source page ↗
            </ExtLink>
          ) : null}
        </div>
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-5">
          <StoredFiles files={data.files} />
          <SourceFiles assetId={asset.id} files={data.sourceFiles} canAcquire={perms.canAcquire} rights={copyright.status} onQueued={refresh} />
          <Jobs jobs={data.jobs} />
          <CopyrightForm
            assetId={asset.id}
            record={copyright}
            canEdit={perms.canResearch && (!APPROVED_STATUSES.includes(copyright.status as never) || perms.canReview)}
            onSaved={refresh}
          />
          <EvidenceSection assetId={asset.id} evidence={data.evidence} canAdd={perms.canResearch} canDelete={perms.canReview} onChanged={refresh} />
          <RestrictionsSection assetId={asset.id} restrictions={data.restrictions} canEdit={perms.canReview} onChanged={refresh} />
        </div>
        <div className="space-y-5">
          <StatusActions
            assetId={asset.id}
            status={copyright.status}
            blockers={data.approvalBlockers}
            canResearch={perms.canResearch}
            canReview={perms.canReview}
            onChanged={refresh}
          />
          <History approvals={data.approvals} />
          <Section title="Research links">
            <ul className="space-y-1.5 text-sm">
              {RESEARCH_LINKS.map((l) => (
                <li key={l.href}>
                  <ExtLink href={l.href}>{l.label} ↗</ExtLink>
                </li>
              ))}
            </ul>
          </Section>
        </div>
      </div>

      {perms.canAcquire && <EditMetadataModal open={editOpen} onOpenChange={setEditOpen} asset={asset} onSaved={refresh} />}
    </div>
  );
}

// ─── stored files ───
function StoredFiles({ files }: { files: StoredFile[] }) {
  const original = files.find((f) => f.role === "original" && f.preview_url);
  return (
    <Section title={`Stored files (${files.length})`}>
      {original?.preview_url ? (
        <video src={original.preview_url} controls preload="metadata" className="mb-4 aspect-video w-full rounded bg-black" />
      ) : null}
      {files.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[700px] text-xs">
            <thead className="text-left uppercase tracking-wide text-itv-muted">
              <tr>
                <th className="pb-2 font-medium">Role / file</th>
                <th className="pb-2 font-medium">Size</th>
                <th className="pb-2 font-medium">Resolution</th>
                <th className="pb-2 font-medium">Codecs</th>
                <th className="pb-2 font-medium">Duration</th>
                <th className="pb-2 font-medium">Stored</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-itv-border">
              {files.map((f) => (
                <tr key={f.id} className="align-top">
                  <td className="py-2 pr-2">
                    <p className="font-medium">{humanize(f.role)}</p>
                    <p className="break-all text-itv-muted">{f.source_filename ?? "—"}</p>
                    <p className="break-all font-mono text-[10px] text-itv-faint">SHA-256 {f.sha256 ?? "—"}</p>
                  </td>
                  <td className="py-2 tabular-nums">{formatBytes(f.size_bytes)}</td>
                  <td className="py-2 tabular-nums">{f.width && f.height ? `${f.width}×${f.height}` : "—"}</td>
                  <td className="py-2">{[f.video_codec, f.audio_codec].filter(Boolean).join(" / ") || "—"}</td>
                  <td className="py-2 tabular-nums">{formatDuration(f.duration_seconds)}</td>
                  <td className="py-2 text-itv-muted">
                    {f.storage_driver}
                    <br />
                    {formatDate(f.downloaded_at, true)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-itv-muted">Nothing downloaded yet.</p>
      )}
    </Section>
  );
}

// ─── source files + acquire ───
function SourceFiles({
  assetId,
  files,
  canAcquire,
  rights,
  onQueued,
}: {
  assetId: string;
  files: SourceFile[];
  canAcquire: boolean;
  rights: string;
  onQueued: () => void;
}) {
  const [when, setWhen] = useState("");
  const [priority, setPriority] = useState("5");
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const [ok, setOk] = useState("");

  const acquire = async (filename: string) => {
    setBusy(filename);
    setErr("");
    setOk("");
    try {
      let scheduledFor: string | undefined;
      if (when) {
        const d = new Date(when);
        if (Number.isNaN(d.getTime())) throw new Error("Invalid schedule time");
        scheduledFor = d.toISOString();
      }
      await api.post(`${FACTORY_API}/assets/${assetId}/acquire`, {
        filename,
        ...(scheduledFor ? { scheduledFor } : {}),
        priority: Math.min(10, Math.max(1, Math.round(Number(priority) || 5))),
      });
      setOk(`Queued ${filename}${scheduledFor ? ` for ${new Date(scheduledFor).toLocaleString()}` : ""}.`);
      onQueued();
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Section title={`Source files (${files.length})`}>
      {canAcquire && files.some((f) => f.isVideo) ? (
        <div className="mb-3 flex flex-wrap items-end gap-3">
          <label>
            <span className={labelCls}>Schedule (optional)</span>
            <input className={fieldCls} type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
          </label>
          <label>
            <span className={labelCls}>Priority (1–10)</span>
            <input className={`${fieldCls} w-24`} type="number" min={1} max={10} value={priority} onChange={(e) => setPriority(e.target.value)} />
          </label>
          {rights === "rejected" ? <p className="pb-2 text-xs text-itv-live">Rights rejected: downloads are blocked.</p> : null}
        </div>
      ) : null}
      {err ? <div className="mb-3"><ErrorLine>{err}</ErrorLine></div> : null}
      {ok ? <p className="mb-3 text-xs text-itv-success">{ok}</p> : null}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[700px] text-xs">
          <thead className="text-left uppercase tracking-wide text-itv-muted">
            <tr>
              <th className="pb-2 font-medium">File</th>
              <th className="pb-2 font-medium">Format</th>
              <th className="pb-2 font-medium">Size</th>
              <th className="pb-2 font-medium">Resolution</th>
              <th className="pb-2 font-medium">Duration</th>
              <th className="pb-2 text-right font-medium">Quality</th>
              <th className="pb-2" />
            </tr>
          </thead>
          <tbody className="divide-y divide-itv-border">
            {sortFiles(files).map((f) => (
              <tr key={f.name} className={`align-top ${f.isVideo ? "" : "text-itv-faint"}`}>
                <td className="py-2 pr-2">
                  <p className="break-all">
                    {f.name}
                    {f.isOriginal ? <span className="ml-1 text-[10px] uppercase text-itv-gold">original</span> : null}
                  </p>
                  <p className="break-all font-mono text-[10px] text-itv-faint">{f.downloadUrl}</p>
                  {f.md5 ? <p className="font-mono text-[10px] text-itv-faint">MD5 {f.md5}</p> : null}
                </td>
                <td className="py-2">{f.format ?? "—"}</td>
                <td className="py-2 tabular-nums">{formatBytes(f.sizeBytes)}</td>
                <td className="py-2 tabular-nums">{f.width && f.height ? `${f.width}×${f.height}` : "—"}</td>
                <td className="py-2 tabular-nums">{formatDuration(f.durationSeconds)}</td>
                <td className="py-2 text-right tabular-nums">{f.qualityScore ?? "—"}</td>
                <td className="py-2 pl-2 text-right">
                  {canAcquire && f.isVideo ? (
                    <Button
                      size="sm"
                      variant="subtle"
                      isLoading={busy === f.name}
                      disabled={!!busy || rights === "rejected"}
                      onClick={() => void acquire(f.name)}
                    >
                      Download
                    </Button>
                  ) : null}
                </td>
              </tr>
            ))}
            {!files.length && (
              <tr>
                <td colSpan={7} className="py-3 text-itv-muted">
                  The source listed no files for this item.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

function Jobs({ jobs }: { jobs: AcqJob[] }) {
  return (
    <Section
      title={`Acquisition jobs (${jobs.length})`}
      actions={
        <Link href="/admin/factory/queue" className="text-xs text-itv-accent hover:underline">
          Open queue
        </Link>
      }
    >
      {jobs.length ? (
        <ul className="divide-y divide-itv-border">
          {jobs.map((j) => {
            const pct = Number(j.progress_pct ?? 0);
            return (
              <li key={j.id} className="py-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="break-all">{j.source_filename}</span>
                  <Badge tone={jobStatusTone(j.status)}>{humanize(j.status)}</Badge>
                </div>
                <ProgressBar value={pct} className="mt-1.5" tone={j.status === "failed" ? "live" : j.status === "completed" ? "success" : "accent"} />
                <p className="mt-1 tabular-nums text-itv-muted">
                  {pct.toFixed(0)}% · {formatBytes(j.bytes_downloaded ?? 0)} / {formatBytes(j.expected_size_bytes)} · attempts {j.attempts} · created{" "}
                  {formatDate(j.created_at, true)}
                  {j.scheduled_for ? ` · scheduled ${formatDate(j.scheduled_for, true)}` : ""}
                </p>
                {j.error ? <p className="mt-0.5 text-itv-live">{j.error}</p> : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-sm text-itv-muted">No downloads requested.</p>
      )}
    </Section>
  );
}

// ─── copyright record ───
const TEXT_FIELDS: Array<{ key: keyof CopyrightRecord; label: string; area?: boolean }> = [
  { key: "country_of_origin", label: "Country of origin" },
  { key: "copyright_holder", label: "Copyright holder" },
  { key: "license_type", label: "License type" },
  { key: "license_url", label: "License URL" },
  { key: "registration_info", label: "Registration info", area: true },
  { key: "renewal_info", label: "Renewal info", area: true },
  { key: "public_domain_basis", label: "Public-domain basis", area: true },
  { key: "source_edition", label: "Source edition", area: true },
  { key: "attribution_text", label: "Attribution text", area: true },
  { key: "geographic_restrictions", label: "Geographic restrictions", area: true },
  { key: "music_rights", label: "Music rights", area: true },
  { key: "underlying_work_rights", label: "Underlying work rights", area: true },
  { key: "restoration_rights", label: "Restoration rights", area: true },
  { key: "artwork_rights", label: "Artwork rights", area: true },
];
const TRI_FIELDS: Array<{ key: keyof CopyrightRecord; label: string }> = [
  { key: "commercial_use", label: "Commercial use" },
  { key: "derivative_works", label: "Derivative works" },
  { key: "public_exhibition", label: "Public exhibition" },
  { key: "streaming", label: "Streaming" },
  { key: "ad_supported", label: "Ad-supported" },
  { key: "attribution_required", label: "Attribution required" },
];
const dateOnly = (v: unknown) => (typeof v === "string" && v ? v.slice(0, 10) : "");
const triToStr = (v: unknown) => (v === true ? "yes" : v === false ? "no" : "");
const strToTri = (v: string): Tri => (v === "yes" ? true : v === "no" ? false : null);

function recordToForm(r: CopyrightRecord): Record<string, string> {
  const f: Record<string, string> = {
    original_release_date: dateOnly(r.original_release_date),
    permission_expires_at: dateOnly(r.permission_expires_at),
  };
  for (const t of TEXT_FIELDS) f[t.key as string] = (r[t.key] as string | null) ?? "";
  for (const t of TRI_FIELDS) f[t.key as string] = triToStr(r[t.key]);
  return f;
}

function CopyrightForm({
  assetId,
  record,
  canEdit,
  onSaved,
}: {
  assetId: string;
  record: CopyrightRecord;
  canEdit: boolean;
  onSaved: () => void;
}) {
  const [f, setF] = useState<Record<string, string>>(() => recordToForm(record));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [saved, setSaved] = useState(false);
  const [dirty, setDirty] = useState(false);

  // Pick up server changes unless the user is mid-edit.
  useEffect(() => {
    if (!dirty) setF(recordToForm(record));
  }, [record, dirty]);

  const set = (k: string, v: string) => {
    setDirty(true);
    setSaved(false);
    setF((p) => ({ ...p, [k]: v }));
  };
  const approved = APPROVED_STATUSES.includes(record.status as never);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (approved && !confirm("This record is approved. Saving changes sends it back to pending review. Continue?")) return;
    setBusy(true);
    setErr("");
    try {
      const body: Record<string, unknown> = {
        original_release_date: f.original_release_date || null,
        permission_expires_at: f.permission_expires_at || null,
      };
      for (const t of TEXT_FIELDS) body[t.key as string] = f[t.key as string].trim() || null;
      for (const t of TRI_FIELDS) body[t.key as string] = strToTri(f[t.key as string]);
      await api.patch(`${FACTORY_API}/assets/${assetId}/copyright`, body);
      setDirty(false);
      setSaved(true);
      onSaved();
    } catch (e2) {
      setErr(errMsg(e2));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title="Copyright record">
      <form onSubmit={save}>
        <fieldset disabled={!canEdit} className="space-y-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
            <label>
              <span className={labelCls}>Original release date</span>
              <input className={fieldCls} type="date" value={f.original_release_date} onChange={(e) => set("original_release_date", e.target.value)} />
            </label>
            <label>
              <span className={labelCls}>Permission expires</span>
              <input className={fieldCls} type="date" value={f.permission_expires_at} onChange={(e) => set("permission_expires_at", e.target.value)} />
            </label>
            {TEXT_FIELDS.filter((t) => !t.area).map((t) => (
              <label key={t.key as string}>
                <span className={labelCls}>{t.label}</span>
                <input
                  className={fieldCls}
                  type={t.key === "license_url" ? "url" : "text"}
                  value={f[t.key as string]}
                  onChange={(e) => set(t.key as string, e.target.value)}
                />
              </label>
            ))}
          </div>

          <div>
            <p className={labelCls}>Permissions</p>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
              {TRI_FIELDS.map((t) => (
                <label key={t.key as string}>
                  <span className="mb-1 block text-xs text-itv-text">{t.label}</span>
                  <select
                    className={`${fieldCls} ${f[t.key as string] === "" ? "text-itv-warn" : f[t.key as string] === "no" ? "text-itv-live" : ""}`}
                    value={f[t.key as string]}
                    onChange={(e) => set(t.key as string, e.target.value)}
                  >
                    <option value="">Unanswered</option>
                    <option value="yes">Yes</option>
                    <option value="no">No</option>
                  </select>
                </label>
              ))}
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            {TEXT_FIELDS.filter((t) => t.area).map((t) => (
              <label key={t.key as string}>
                <span className={labelCls}>{t.label}</span>
                <textarea className={fieldCls} rows={2} value={f[t.key as string]} onChange={(e) => set(t.key as string, e.target.value)} />
              </label>
            ))}
          </div>
        </fieldset>
        {err ? <div className="mt-3"><ErrorLine>{err}</ErrorLine></div> : null}
        {canEdit ? (
          <div className="mt-4 flex items-center gap-3">
            <Button type="submit" size="sm" isLoading={busy} disabled={!dirty}>
              Save record
            </Button>
            {approved ? <span className="text-xs text-itv-warn">Editing an approved record sends it back for review.</span> : null}
            {saved ? <span className="text-xs text-itv-success">Saved.</span> : null}
          </div>
        ) : (
          <p className="mt-3 text-xs text-itv-muted">
            {approved ? "Only a copyright reviewer can edit an approved record." : "Read only: research needs the acquisition manager or copyright reviewer role."}
          </p>
        )}
      </form>
    </Section>
  );
}

// ─── evidence ───
function EvidenceSection({
  assetId,
  evidence,
  canAdd,
  canDelete,
  onChanged,
}: {
  assetId: string;
  evidence: Evidence[];
  canAdd: boolean;
  canDelete: boolean;
  onChanged: () => void;
}) {
  const [kind, setKind] = useState<string>("copyright_office_search");
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const add = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      await api.post(`${FACTORY_API}/assets/${assetId}/copyright/evidence`, {
        kind,
        title: title.trim(),
        url: url.trim() || null,
        body: body.trim() || null,
      });
      setTitle("");
      setUrl("");
      setBody("");
      onChanged();
    } catch (e2) {
      setErr(errMsg(e2));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (ev: Evidence) => {
    if (!confirm(`Delete evidence “${ev.title}”? This can't be undone.`)) return;
    try {
      await api.delete(`${FACTORY_API}/evidence/${ev.id}`);
      onChanged();
    } catch (e2) {
      setErr(errMsg(e2));
    }
  };

  const counting = evidence.filter((e) => e.counts_as_evidence).length;
  return (
    <Section title={`Evidence (${counting} counting · ${evidence.length} total)`}>
      <ul className="divide-y divide-itv-border">
        {evidence.map((ev) => {
          const noCount = !ev.counts_as_evidence || ev.kind === "source_claim" || ev.kind === "note";
          return (
            <li key={ev.id} className="py-2.5 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={noCount ? "neutral" : "accent"}>{humanize(ev.kind)}</Badge>
                    <span className="font-medium">{ev.title}</span>
                    {noCount ? <span className="text-[11px] text-itv-warn">doesn&apos;t count as evidence</span> : null}
                  </div>
                  {ev.url ? (
                    <ExtLink href={ev.url} className="mt-1 block break-all text-xs">
                      {ev.url}
                    </ExtLink>
                  ) : null}
                  {ev.body ? <p className="mt-1 whitespace-pre-line text-xs text-itv-muted">{ev.body}</p> : null}
                  <p className="mt-1 text-[11px] text-itv-faint">
                    {ev.added_by_email ?? "system"} · {formatDate(ev.created_at, true)}
                  </p>
                </div>
                {canDelete && ev.kind !== "source_claim" ? (
                  <Button size="sm" variant="ghost" onClick={() => void remove(ev)}>
                    Delete
                  </Button>
                ) : null}
              </div>
            </li>
          );
        })}
        {!evidence.length && <li className="py-2 text-sm text-itv-muted">No evidence recorded.</li>}
      </ul>
      {err ? <div className="mt-3"><ErrorLine>{err}</ErrorLine></div> : null}
      {canAdd ? (
        <form onSubmit={add} className="mt-4 space-y-2 rounded-md border border-itv-border bg-itv-surface2 p-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-itv-muted">Add evidence</p>
          <div className="grid gap-2 md:grid-cols-3">
            <label>
              <span className={labelCls}>Kind</span>
              <select className={fieldCls} value={kind} onChange={(e) => setKind(e.target.value)}>
                {EVIDENCE_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {humanize(k)}
                    {k === "note" ? " (doesn't count)" : ""}
                  </option>
                ))}
              </select>
            </label>
            <label className="md:col-span-2">
              <span className={labelCls}>Title</span>
              <input className={fieldCls} required minLength={2} value={title} onChange={(e) => setTitle(e.target.value)} />
            </label>
          </div>
          <label className="block">
            <span className={labelCls}>URL (optional)</span>
            <input className={fieldCls} type="url" value={url} onChange={(e) => setUrl(e.target.value)} />
          </label>
          <label className="block">
            <span className={labelCls}>Details (optional)</span>
            <textarea className={fieldCls} rows={3} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Search terms, registration numbers, what was found…" />
          </label>
          <Button type="submit" size="sm" isLoading={busy}>
            Add evidence
          </Button>
        </form>
      ) : null}
    </Section>
  );
}

// ─── restrictions ───
function RestrictionsSection({
  assetId,
  restrictions,
  canEdit,
  onChanged,
}: {
  assetId: string;
  restrictions: Restriction[];
  canEdit: boolean;
  onChanged: () => void;
}) {
  const [territory, setTerritory] = useState("US");
  const [allowed, setAllowed] = useState("yes");
  const [platforms, setPlatforms] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const add = async (e: FormEvent) => {
    e.preventDefault();
    const t = territory.trim().toUpperCase();
    if (!/^([A-Z]{2}|WW)$/.test(t)) return setErr("Territory must be a 2-letter country code or WW");
    setBusy(true);
    setErr("");
    try {
      await api.post(`${FACTORY_API}/assets/${assetId}/copyright/restrictions`, {
        territory: t,
        allowed: allowed === "yes",
        platforms: platforms
          .split(",")
          .map((p) => p.trim())
          .filter(Boolean),
        note: note.trim() || null,
      });
      setPlatforms("");
      setNote("");
      onChanged();
    } catch (e2) {
      setErr(errMsg(e2));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (r: Restriction) => {
    if (!confirm(`Remove the ${r.territory} restriction?`)) return;
    try {
      await api.delete(`${FACTORY_API}/restrictions/${r.id}`);
      onChanged();
    } catch (e2) {
      setErr(errMsg(e2));
    }
  };

  return (
    <Section title={`Territory & platform restrictions (${restrictions.length})`}>
      <table className="w-full text-sm">
        <tbody className="divide-y divide-itv-border">
          {restrictions.map((r) => (
            <tr key={r.id}>
              <td className="py-1.5 font-mono">{r.territory}</td>
              <td className="py-1.5">
                <Badge tone={r.allowed ? "success" : "live"}>{r.allowed ? "Allowed" : "Not allowed"}</Badge>
              </td>
              <td className="py-1.5 text-xs text-itv-muted">{r.platforms?.length ? r.platforms.join(", ") : "all platforms"}</td>
              <td className="py-1.5 text-xs text-itv-muted">{r.note ?? ""}</td>
              <td className="py-1.5 text-right">
                {canEdit ? (
                  <Button size="sm" variant="ghost" onClick={() => void remove(r)}>
                    Remove
                  </Button>
                ) : null}
              </td>
            </tr>
          ))}
          {!restrictions.length && (
            <tr>
              <td className="py-2 text-itv-muted">No restrictions recorded.</td>
            </tr>
          )}
        </tbody>
      </table>
      {err ? <div className="mt-3"><ErrorLine>{err}</ErrorLine></div> : null}
      {canEdit ? (
        <form onSubmit={add} className="mt-3 grid grid-cols-2 items-end gap-2 md:grid-cols-6">
          <label>
            <span className={labelCls}>Territory</span>
            <input className={fieldCls} maxLength={2} value={territory} onChange={(e) => setTerritory(e.target.value)} />
          </label>
          <label>
            <span className={labelCls}>Allowed</span>
            <select className={fieldCls} value={allowed} onChange={(e) => setAllowed(e.target.value)}>
              <option value="yes">Allowed</option>
              <option value="no">Not allowed</option>
            </select>
          </label>
          <label className="md:col-span-2">
            <span className={labelCls}>Platforms (comma list)</span>
            <input className={fieldCls} value={platforms} onChange={(e) => setPlatforms(e.target.value)} placeholder="fast, avod, transit" />
          </label>
          <label>
            <span className={labelCls}>Note</span>
            <input className={fieldCls} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <Button type="submit" size="sm" isLoading={busy}>
            Add
          </Button>
        </form>
      ) : null}
    </Section>
  );
}

// ─── status actions ───
type Pending = { to: string; label: string; requireNote: boolean };

function StatusActions({
  assetId,
  status,
  blockers,
  canResearch,
  canReview,
  onChanged,
}: {
  assetId: string;
  status: string;
  blockers: Record<string, string[]>;
  canResearch: boolean;
  canReview: boolean;
  onChanged: () => void;
}) {
  const [pending, setPending] = useState<Pending | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [serverBlockers, setServerBlockers] = useState<string[]>([]);

  const go = async (to: string, n?: string) => {
    setBusy(true);
    setErr("");
    setServerBlockers([]);
    try {
      await api.post(`${FACTORY_API}/assets/${assetId}/copyright/status`, { to, note: n?.trim() || null });
      setPending(null);
      setNote("");
      onChanged();
    } catch (e) {
      setErr(errMsg(e));
      setServerBlockers(errBlockers(e));
    } finally {
      setBusy(false);
    }
  };

  const approvals: Array<{ to: string; label: string }> = [
    { to: "approved_public_domain", label: "Approve — public domain" },
    { to: "approved_commercial_license", label: "Approve — commercial license" },
    { to: "approved_with_restrictions", label: "Approve — with restrictions" },
  ];

  return (
    <Section title="Rights status">
      <div className="mb-3 flex items-center gap-2">
        <Badge tone={rightsTone(status)}>{rightsLabel(status)}</Badge>
      </div>
      {!pending && err ? (
        <div className="mb-3 space-y-1">
          <ErrorLine>{err}</ErrorLine>
          {serverBlockers.length ? (
            <ul className="list-disc pl-5 text-xs text-itv-live">
              {serverBlockers.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      <div className="space-y-2">
        {canResearch && can(status, "research_required") ? (
          <Button size="sm" variant="subtle" className="w-full" isLoading={busy && !pending} onClick={() => void go("research_required")}>
            Mark research required
          </Button>
        ) : null}
        {canResearch && can(status, "pending_review") ? (
          <Button size="sm" variant="gold" className="w-full" isLoading={busy && !pending} onClick={() => void go("pending_review")}>
            Submit for review
          </Button>
        ) : null}

        {canReview &&
          approvals
            .filter((a) => can(status, a.to))
            .map((a) => {
              const b = blockers[a.to] ?? [];
              return (
                <div key={a.to} className="rounded-md border border-itv-border p-2">
                  <Button
                    size="sm"
                    variant="primary"
                    className="w-full"
                    disabled={b.length > 0 || busy}
                    onClick={() => {
                      setErr("");
                      setPending({ to: a.to, label: a.label, requireNote: true });
                    }}
                  >
                    {a.label}
                  </Button>
                  {b.length ? (
                    <ul className="mt-2 list-disc space-y-0.5 pl-5 text-[11px] text-itv-warn">
                      {b.map((x) => (
                        <li key={x}>{x}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-1.5 text-[11px] text-itv-muted">All required information present.</p>
                  )}
                </div>
              );
            })}

        {canReview && can(status, "rejected") ? (
          <Button
            size="sm"
            variant="live"
            className="w-full"
            disabled={busy}
            onClick={() => {
              setErr("");
              setPending({ to: "rejected", label: "Reject rights", requireNote: false });
            }}
          >
            Reject
          </Button>
        ) : null}
        {canReview && can(status, "expired_permission") ? (
          <Button
            size="sm"
            variant="ghost"
            className="w-full"
            disabled={busy}
            onClick={() => {
              setErr("");
              setPending({ to: "expired_permission", label: "Expire permission", requireNote: false });
            }}
          >
            Expire permission
          </Button>
        ) : null}
        {!canResearch && !canReview ? <p className="text-xs text-itv-muted">You have read-only access to rights.</p> : null}
      </div>

      <Modal
        open={!!pending}
        onOpenChange={(o) => {
          if (!o) {
            setPending(null);
            setErr("");
            setServerBlockers([]);
          }
        }}
        title={pending?.label}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (pending) void go(pending.to, note);
          }}
          className="space-y-3"
        >
          <p className="text-sm text-itv-muted">
            {pending?.requireNote
              ? "Summarise the basis for this approval. The note is stored permanently in the approval history."
              : "Add a note explaining this decision (recommended)."}
          </p>
          <textarea
            className={fieldCls}
            rows={5}
            required={pending?.requireNote}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={pending?.requireNote ? "e.g. Published 1952 without notice; no renewal found in 1979–1981 CCE search (evidence #2)." : ""}
          />
          {err ? <ErrorLine>{err}</ErrorLine> : null}
          {serverBlockers.length ? (
            <ul className="list-disc pl-5 text-xs text-itv-live">
              {serverBlockers.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button type="button" size="sm" variant="ghost" onClick={() => setPending(null)}>
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              variant={pending?.to === "rejected" ? "live" : "primary"}
              isLoading={busy}
              disabled={pending?.requireNote && !note.trim()}
            >
              Confirm
            </Button>
          </div>
        </form>
      </Modal>
    </Section>
  );
}

function History({ approvals }: { approvals: Approval[] }) {
  return (
    <Section title="Approval history">
      {approvals.length ? (
        <ol className="relative space-y-3 border-l border-itv-border pl-4">
          {approvals.map((a, i) => (
            <li key={a.id ?? `${a.created_at}-${i}`} className="text-xs">
              <span className="absolute -left-[5px] mt-1 h-2.5 w-2.5 rounded-full border border-itv-border bg-itv-surface3" aria-hidden />
              <p>
                <span className="text-itv-muted">{a.from_status ? rightsLabel(a.from_status) : "—"}</span> →{" "}
                <span className="font-medium">{rightsLabel(a.to_status)}</span>
              </p>
              <p className="text-itv-faint">
                {a.decided_by_email ?? (a.actor_kind ? humanize(a.actor_kind) : "system")} · {formatDate(a.created_at, true)}
              </p>
              {a.note ? <p className="mt-0.5 whitespace-pre-line text-itv-muted">{a.note}</p> : null}
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-sm text-itv-muted">No decisions yet.</p>
      )}
    </Section>
  );
}

// ─── metadata ───
function EditMetadataModal({
  open,
  onOpenChange,
  asset,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  asset: Asset;
  onSaved: () => void;
}) {
  const init = () => ({
    title: asset.title ?? "",
    kind: asset.kind ?? "movie",
    category: asset.category ?? "",
    series_title: asset.series_title ?? "",
    season_number: asset.season_number != null ? String(asset.season_number) : "",
    episode_number: asset.episode_number != null ? String(asset.episode_number) : "",
    release_year: asset.release_year != null ? String(asset.release_year) : "",
    language: asset.language ?? "",
  });
  const [f, setF] = useState(init);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    if (open) {
      setF(init());
      setErr("");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const num = (v: string) => (v.trim() === "" ? null : Number(v));
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      await api.patch(`${FACTORY_API}/assets/${asset.id}`, {
        title: f.title.trim(),
        kind: f.kind,
        category: f.category.trim() || null,
        series_title: f.series_title.trim() || null,
        season_number: num(f.season_number),
        episode_number: num(f.episode_number),
        release_year: num(f.release_year),
        language: f.language.trim() || null,
      });
      onOpenChange(false);
      onSaved();
    } catch (e2) {
      setErr(errMsg(e2));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onOpenChange={onOpenChange} title="Edit metadata">
      <form onSubmit={save} className="space-y-3">
        <label className="block">
          <span className={labelCls}>Title</span>
          <input className={fieldCls} required value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label>
            <span className={labelCls}>Kind</span>
            <select className={fieldCls} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
              {ASSET_KINDS.map((k) => (
                <option key={k} value={k}>
                  {KIND_LABELS[k]}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className={labelCls}>Category</span>
            <input className={fieldCls} value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} />
          </label>
          <label>
            <span className={labelCls}>Release year</span>
            <input className={fieldCls} type="number" min={1870} max={2100} value={f.release_year} onChange={(e) => setF({ ...f, release_year: e.target.value })} />
          </label>
          <label>
            <span className={labelCls}>Language</span>
            <input className={fieldCls} value={f.language} onChange={(e) => setF({ ...f, language: e.target.value })} />
          </label>
        </div>
        {f.kind === "tv_episode" && (
          <div className="grid grid-cols-3 gap-3">
            <label className="col-span-3">
              <span className={labelCls}>Series title</span>
              <input className={fieldCls} value={f.series_title} onChange={(e) => setF({ ...f, series_title: e.target.value })} />
            </label>
            <label>
              <span className={labelCls}>Season</span>
              <input className={fieldCls} type="number" min={0} max={100} value={f.season_number} onChange={(e) => setF({ ...f, season_number: e.target.value })} />
            </label>
            <label>
              <span className={labelCls}>Episode</span>
              <input className={fieldCls} type="number" min={0} max={1000} value={f.episode_number} onChange={(e) => setF({ ...f, episode_number: e.target.value })} />
            </label>
          </div>
        )}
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
