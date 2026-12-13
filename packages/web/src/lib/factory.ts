"use client";
import useSWR from "swr";
import { swrFetcher } from "@/lib/api";

// Shared helpers for the Influence Media Factory admin. All metadata that comes
// from a remote source (titles, descriptions, URLs) is untrusted text: render it
// as plain React text and pass links through safeHref().

export const FACTORY_API = "/api/factory";

// ─── roles ───
export type FactoryRole =
  | "network_admin"
  | "acquisition_manager"
  | "copyright_reviewer"
  | "video_editor"
  | "production_manager"
  | "programming_director"
  | "advertising_manager"
  | "transportation_partner"
  | "screen_operator"
  | "read_only_analyst";

export interface FactoryMe {
  userId?: string;
  platformRole: string;
  factoryRoles: FactoryRole[];
}

export interface FactoryPermissions {
  me: FactoryMe | undefined;
  isLoading: boolean;
  has: (role: FactoryRole) => boolean;
  /** Import, download, queue control, saved searches, metadata edits. */
  canAcquire: boolean;
  /** Approve / reject / expire, restrictions, evidence deletion. */
  canReview: boolean;
  /** Edit research fields, add evidence, submit for review. */
  canResearch: boolean;
  /** Source edits, settings, role grants. */
  isAdmin: boolean;
}

export function useFactoryMe(): FactoryPermissions {
  const { data, isLoading } = useSWR<FactoryMe>(`${FACTORY_API}/me`, swrFetcher, {
    shouldRetryOnError: false,
    revalidateOnFocus: false,
  });
  const roles = data?.factoryRoles ?? [];
  const isAdmin = roles.includes("network_admin");
  const has = (role: FactoryRole) => isAdmin || roles.includes(role);
  return {
    me: data,
    isLoading,
    has,
    isAdmin,
    canAcquire: has("acquisition_manager"),
    canReview: has("copyright_reviewer"),
    canResearch: has("copyright_reviewer") || has("acquisition_manager"),
  };
}

// ─── formatting ───
export function formatBytes(bytes: number | string | null | undefined): string {
  const n = Number(bytes);
  if (bytes === null || bytes === undefined || !Number.isFinite(n)) return "—";
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB", "PB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 100 ? 0 : v >= 10 ? 1 : 2)} ${units[i]}`;
}

export function formatDuration(seconds: number | string | null | undefined): string {
  const n = Number(seconds);
  if (seconds === null || seconds === undefined || !Number.isFinite(n) || n <= 0) return "—";
  const s = Math.round(n);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h) return `${h}h ${String(m).padStart(2, "0")}m`;
  if (m) return `${m}m ${String(sec).padStart(2, "0")}s`;
  return `${sec}s`;
}

export function formatHours(hours: number): string {
  if (!Number.isFinite(hours)) return "—";
  return hours >= 100 ? `${Math.round(hours).toLocaleString()} h` : `${hours.toFixed(1)} h`;
}

export function formatCents(cents: number | null | undefined): string {
  if (cents === null || cents === undefined || !Number.isFinite(Number(cents))) return "—";
  return `$${(Number(cents) / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function formatDate(iso: string | null | undefined, withTime = false): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return withTime ? d.toLocaleString() : d.toLocaleDateString();
}

export function humanize(s: string | null | undefined): string {
  if (!s) return "—";
  return s.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

/** Only http(s) URLs may become links: remote metadata could carry javascript: URLs. */
export function safeHref(url: string | null | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}

// ─── errors ───
export function errMsg(e: unknown): string {
  const err = e as { response?: { data?: { error?: { message?: string } } }; message?: string };
  return err?.response?.data?.error?.message ?? err?.message ?? "Something went wrong";
}

export function errBlockers(e: unknown): string[] {
  const err = e as { response?: { data?: { error?: { blockers?: unknown } } } };
  const b = err?.response?.data?.error?.blockers;
  return Array.isArray(b) ? b.filter((x): x is string => typeof x === "string") : [];
}

// ─── status vocab ───
export type Tone = "neutral" | "accent" | "gold" | "live" | "success" | "warn";

export const RIGHTS_STATUSES = [
  "pending_review",
  "research_required",
  "discovered",
  "unverified",
  "approved_public_domain",
  "approved_commercial_license",
  "approved_with_restrictions",
  "rejected",
  "expired_permission",
] as const;
export type RightsStatus = (typeof RIGHTS_STATUSES)[number];

export const RIGHTS_LABELS: Record<string, string> = {
  discovered: "Discovered",
  unverified: "Unverified",
  research_required: "Research required",
  pending_review: "Pending review",
  approved_public_domain: "Approved — public domain",
  approved_commercial_license: "Approved — commercial license",
  approved_with_restrictions: "Approved — with restrictions",
  rejected: "Rejected",
  expired_permission: "Permission expired",
};

export const RIGHTS_TONES: Record<string, Tone> = {
  discovered: "neutral",
  unverified: "neutral",
  research_required: "warn",
  pending_review: "gold",
  approved_public_domain: "success",
  approved_commercial_license: "success",
  approved_with_restrictions: "success",
  rejected: "live",
  expired_permission: "live",
};

export const rightsLabel = (s: string | null | undefined) => (s ? RIGHTS_LABELS[s] ?? humanize(s) : "—");
export const rightsTone = (s: string | null | undefined): Tone => (s ? RIGHTS_TONES[s] ?? "neutral" : "neutral");

export const APPROVED_STATUSES = [
  "approved_public_domain",
  "approved_commercial_license",
  "approved_with_restrictions",
] as const;

export const ASSET_STATUS_TONES: Record<string, Tone> = {
  discovered: "neutral",
  queued: "accent",
  downloading: "accent",
  acquired: "success",
  failed: "live",
  rejected: "live",
};
export const assetStatusTone = (s: string | null | undefined): Tone => (s ? ASSET_STATUS_TONES[s] ?? "neutral" : "neutral");

export const JOB_STATUS_TONES: Record<string, Tone> = {
  queued: "neutral",
  scheduled: "neutral",
  downloading: "accent",
  verifying: "accent",
  processing: "accent",
  paused: "warn",
  completed: "success",
  failed: "live",
  cancelled: "neutral",
};
export const jobStatusTone = (s: string | null | undefined): Tone => (s ? JOB_STATUS_TONES[s] ?? "neutral" : "neutral");

export const LIVE_JOB_STATUSES = ["queued", "scheduled", "downloading", "verifying", "processing"];

/**
 * Discovery license badge. Never green and never "cleared": a source's license
 * text is a claim, not a rights determination.
 */
export function licenseBadge(licenseClass: string | null | undefined, label?: string | null): { tone: Tone; text: string } {
  const c = licenseClass ?? "";
  if (c.startsWith("reject")) return { tone: "live", text: label || humanize(c) };
  if (c === "needs_reviewer" || c === "research_required") return { tone: "warn", text: label || humanize(c) };
  if (c === "claims_public_domain" || c === "us_government_work" || c === "commercial_ok_attribution")
    return { tone: "neutral", text: `${label || humanize(c)} (claim)` };
  return { tone: "warn", text: label || (c ? humanize(c) : "Unknown license") };
}

export const ASSET_KINDS = [
  "movie",
  "tv_episode",
  "documentary",
  "short",
  "animation",
  "commercial",
  "other",
] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];
export const KIND_LABELS: Record<string, string> = {
  movie: "Movie",
  tv_episode: "TV episode",
  documentary: "Documentary",
  short: "Short",
  animation: "Animation",
  commercial: "Commercial",
  other: "Other",
};

export const EVIDENCE_KINDS = [
  "copyright_office_search",
  "renewal_search",
  "license_document",
  "supplier_contract",
  "publication_proof",
  "reference_guide",
  "note",
] as const;

/** Shared form-field classes, matching the rest of the admin. */
export const fieldCls =
  "w-full rounded-md border border-itv-border bg-itv-bg px-3 py-2 text-sm text-itv-text placeholder:text-itv-faint focus:border-itv-accent focus:outline-none";
export const labelCls = "mb-1 block text-[11px] font-medium uppercase tracking-wide text-itv-muted";

// ─── shared API shapes ───
export interface SourceFile {
  name: string;
  format: string | null;
  sizeBytes: number | null;
  md5: string | null;
  width: number | null;
  height: number | null;
  durationSeconds: number | null;
  isOriginal: boolean;
  isVideo: boolean;
  downloadUrl: string;
  qualityScore: number;
}

export interface LicenseInfo {
  licenseClass: string;
  label: string;
  concerns: string[];
}

export interface FactorySource {
  slug: string;
  name: string;
  adapter: string;
  has_adapter: boolean;
  base_url: string;
  documentation_url: string | null;
  allowed_hosts: string[];
  auth_required: boolean;
  api_key_ref: string | null;
  rate_limit_per_minute: number;
  status: string;
  reliability_score: number;
  automated_download: boolean;
  manual_import: boolean;
  last_successful_connection: string | null;
  last_discovery_run: string | null;
  error_history: Array<{ at: string; message: string }> | null;
  notes: string | null;
}

/** Sort video files first, then by quality. */
export function sortFiles(files: SourceFile[]): SourceFile[] {
  return [...files].sort((a, b) => Number(b.isVideo) - Number(a.isVideo) || (b.qualityScore ?? 0) - (a.qualityScore ?? 0));
}
