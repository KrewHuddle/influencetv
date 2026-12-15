"use client";
import { useRef } from "react";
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
  /** Production: analyses, plans, series, EDLs, renders. */
  canEdit: boolean;
  /** Production: episode review, series approval, branding templates. */
  canApprove: boolean;
  /** Programming: collections, clocks, dayparts, schedules. */
  canProgram: boolean;
  /** Publish approved episodes and file series into collections. */
  canPublish: boolean;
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
    canEdit: has("video_editor") || has("production_manager"),
    canApprove: has("production_manager"),
    canProgram: has("programming_director"),
    canPublish: has("production_manager") || has("programming_director"),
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

// ─── production (Phase 2) ───

/** Source-time formatter: m:ss.s (h:mm:ss.s past an hour). */
export function formatTimecode(seconds: number | string | null | undefined): string {
  const n = Number(seconds);
  if (seconds === null || seconds === undefined || !Number.isFinite(n) || n < 0) return "—";
  const tenths = Math.round(n * 10);
  const h = Math.floor(tenths / 36000);
  const m = Math.floor((tenths % 36000) / 600);
  const s = (tenths % 600) / 10;
  const ss = s.toFixed(1).padStart(4, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** Parses "h:mm:ss.s", "m:ss.s" or plain seconds. Returns null when invalid. */
export function parseTimecode(input: string): number | null {
  const t = input.trim();
  if (!t) return null;
  const parts = t.split(":");
  if (parts.length > 3 || parts.some((p) => !/^\d+(\.\d+)?$/.test(p))) return null;
  const nums = parts.map(Number);
  const v = nums.reduce((acc, x) => acc * 60 + x, 0);
  return Number.isFinite(v) ? Math.round(v * 1000) / 1000 : null;
}

export const ANALYSIS_STATUS_TONES: Record<string, Tone> = {
  queued: "neutral",
  running: "accent",
  completed: "success",
  failed: "live",
};
export const analysisStatusTone = (s: string | null | undefined): Tone => (s ? ANALYSIS_STATUS_TONES[s] ?? "neutral" : "neutral");
export const LIVE_ANALYSIS_STATUSES = ["queued", "running"];

export const RENDER_STATUS_TONES: Record<string, Tone> = {
  queued: "neutral",
  running: "accent",
  completed: "success",
  failed: "live",
  cancelled: "neutral",
};
export const renderStatusTone = (s: string | null | undefined): Tone => (s ? RENDER_STATUS_TONES[s] ?? "neutral" : "neutral");
export const LIVE_RENDER_STATUSES = ["queued", "running"];

export const EPISODE_STATUS_TONES: Record<string, Tone> = {
  draft: "neutral",
  rendering: "accent",
  rendered: "gold",
  approved: "success",
  rejected: "live",
};
export const episodeStatusTone = (s: string | null | undefined): Tone => (s ? EPISODE_STATUS_TONES[s] ?? "neutral" : "neutral");

export const SERIES_STATUSES = ["draft", "in_production", "approved", "archived"] as const;
export const SERIES_STATUS_TONES: Record<string, Tone> = {
  draft: "neutral",
  in_production: "accent",
  approved: "success",
  archived: "neutral",
};
export const seriesStatusTone = (s: string | null | undefined): Tone => (s ? SERIES_STATUS_TONES[s] ?? "neutral" : "neutral");

export interface FfmpegCaps {
  drawtext: boolean;
  subtitles: boolean;
  scdet: boolean;
  silencedetect: boolean;
  loudnorm: boolean;
}

export interface ProductionCapabilities {
  ffmpeg: FfmpegCaps | null;
  whisper: { available: boolean; reason: string | null; model: string | null };
  ai: {
    enabled: boolean;
    model: string | null;
    effort: string | null;
    priced: boolean;
    budgetCents: number;
    spentCents: number;
  };
}

export interface ProductionSummary {
  analyses: Record<string, number>;
  renders: Record<string, number>;
  episodes: Record<string, number>;
  series: Record<string, number>;
}

export interface AnalysisRow {
  id: string;
  asset_id: string;
  status: string;
  progress: number;
  stages: Record<string, string> | null;
  duration_seconds: number | string | null;
  scene_count: number | null;
  error: string | null;
  segment_count: number | null;
  language: string | null;
  transcript_model?: string | null;
  scene_threshold?: number | string | null;
  transcribe?: boolean;
  created_at: string;
}

export interface PlanSummary {
  id: string;
  provider: string;
  model: string | null;
  target_episode_seconds: number;
  cost_cents: number | string | null;
  fallback_reason: string | null;
  episode_count: number | null;
  created_at: string;
}

export interface AnalysisDetail extends AnalysisRow {
  scenes: Array<{ idx: number; start: number; end: number; cutScore: number | null }>;
  silences: Array<{ start: number; end: number }>;
  segments: Array<{ idx: number; start: number; end: number; text: string }>;
  plans: PlanSummary[];
}

export interface PlanEpisode {
  title: string;
  synopsis: string;
  hook: string;
  start: number;
  end: number;
}

export interface PlanRow {
  id: string;
  provider: string;
  model: string | null;
  fallback_reason: string | null;
  cost_cents: number | string | null;
  target_episode_seconds?: number;
  created_at?: string;
  result: {
    seriesTitle?: string | null;
    logline?: string | null;
    contentNotes?: string[] | null;
    episodes: PlanEpisode[];
  };
  cached?: boolean;
}

export interface SeriesRow {
  id: string;
  title: string;
  status: string;
  asset_id: string;
  asset_title: string;
  thumbnail_url: string | null;
  episode_count: number;
  approved_count: number;
  rendered_count: number;
  target_episode_seconds: number;
  updated_at: string;
}

export interface Clip {
  start: number;
  end: number;
  label?: string;
}

export interface LatestRender {
  id: string;
  edl_id?: string;
  status: string;
  progress: number;
  warnings: string[] | null;
  error: string | null;
  out_duration: number | string | null;
  out_size: number | string | null;
  preview_url: string | null;
  srt_url: string | null;
  vtt_url: string | null;
  finished_at: string | null;
}

export interface EpisodeDetail {
  id: string;
  episode_number: number;
  title: string;
  synopsis: string | null;
  hook: string | null;
  status: string;
  review_note: string | null;
  reviewed_at: string | null;
  current_edl_id?: string | null;
  edl_version: number | null;
  clips: Clip[] | null;
  total_seconds: number | string | null;
  latest_render: LatestRender | null;
}

export interface BrandingTemplate {
  id: string;
  name: string;
  intro_text: string | null;
  outro_text: string | null;
  intro_seconds: number | string;
  outro_seconds: number | string;
  background_color: string;
  text_color: string;
  output_width: number;
  output_height: number;
  burn_captions: boolean;
  normalize_audio: boolean;
  is_default: boolean;
}

export interface SeriesDetail {
  id: string;
  title: string;
  logline: string | null;
  description: string | null;
  status: string;
  asset_id: string;
  asset_title: string;
  asset_year: number | null;
  target_episode_seconds?: number;
  branding_template_id: string | null;
  branding: BrandingTemplate | null;
  rights_blockers: string[];
  source: { duration_seconds: number; preview_url: string | null };
  episodes: EpisodeDetail[];
}

export interface EdlVersion {
  id: string;
  version: number;
  clips: Clip[];
  total_seconds: number | string;
  source: string;
  note: string | null;
  created_by_email: string | null;
  created_at: string;
}

export interface RenderRow {
  id: string;
  episode_id: string;
  status: string;
  progress: number;
  error: string | null;
  warnings: string[] | null;
  attempts: number;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  episode_number: number;
  episode_title: string;
  series_id: string;
  series_title: string;
  edl_version: number;
  total_seconds: number | string;
}

/** The 16:9 output sizes the renderer accepts. */
export const BRANDING_SIZES = [
  { w: 640, h: 360 },
  { w: 854, h: 480 },
  { w: 1280, h: 720 },
  { w: 1920, h: 1080 },
] as const;

/**
 * Signed media URLs are re-issued on every fetch, so a polled page would reload
 * its <video> each time. Keep the first URL seen for `key` (e.g. a render id)
 * and only take a fresh one when the key changes or the kept URL is older than
 * `maxAgeMs` (signatures last 15 minutes). Returns a safeHref-checked URL.
 */
export function useStableUrl(key: string | null | undefined, url: string | null | undefined, maxAgeMs = 10 * 60_000): string | undefined {
  const ref = useRef<{ key: string; url: string; at: number } | null>(null);
  const safe = safeHref(url);
  if (!key || !safe) {
    if (!key) ref.current = null;
    return ref.current && ref.current.key === key ? ref.current.url : undefined;
  }
  const cur = ref.current;
  if (!cur || cur.key !== key || Date.now() - cur.at > maxAgeMs) {
    ref.current = { key, url: safe, at: Date.now() };
  }
  return ref.current!.url;
}

// ─── programming (Phase 3) ───
export const RATINGS = ["G", "PG", "PG-13", "TV-14", "TV-MA"] as const;
export const DAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const SEGMENT_KINDS = ["ident", "program", "ad_break", "transition"] as const;
export type SegmentKind = (typeof SEGMENT_KINDS)[number];
export const SEGMENT_LABELS: Record<SegmentKind, string> = {
  ident: "Network ID",
  program: "Program",
  ad_break: "Ad break",
  transition: "Transition",
};

export interface Collection {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  logo_url: string | null;
  artwork_url: string | null;
  branding_template_id: string | null;
  branding_name: string | null;
  default_runtime_seconds: number;
  max_rating: string;
  ads_allowed: boolean;
  max_ad_seconds: number;
  destinations: Destination[];
  transit_category: string | null;
  channel_id: string | null;
  channel_name: string | null;
  status: "active" | "archived";
  series_count: number;
  published_episodes: number;
}

export interface ClockSegment {
  kind: SegmentKind;
  seconds: number;
  label?: string;
}

export interface ProgrammingClock {
  id: string;
  name: string;
  description: string | null;
  provider: string | null;
  segments: ClockSegment[];
  ident_video_id: string | null;
  ident_title: string | null;
  ident_seconds: number | null;
  transition_video_id: string | null;
  transition_title: string | null;
  transition_seconds: number | null;
  is_default: boolean;
  block_count: number;
}

export interface LinearChannel {
  id: string;
  name: string;
  slug: string;
  status: string;
  timezone: string;
  hls_output_url: string | null;
  blocks: number;
  scheduled_until: string | null;
}

export interface ProgrammingBlock {
  id: string;
  channel_id: string;
  channel_name: string;
  name: string;
  clock_id: string;
  clock_name: string;
  collection_ids: string[];
  collection_names: string[] | null;
  days_of_week: number[];
  start_time: string;
  end_time: string;
  priority: number;
  min_repeat_hours: number;
  active: boolean;
}

/** Where a factory series airs; chosen before it goes live. */
export const DESTINATIONS = ["transit_app", "influence_tv", "linear"] as const;
export type Destination = (typeof DESTINATIONS)[number];
export const DESTINATION_LABELS: Record<Destination, string> = {
  transit_app: "Transit TV app",
  influence_tv: "Influence TV On Demand",
  linear: "Linear channels",
};
export const destinationLabel = (d: string): string => DESTINATION_LABELS[d as Destination] ?? d;
/** Micro-series air only in the Transit TV app; the API refuses anything else. */
export const FACTORY_DESTINATIONS = ["transit_app"] as const;

/** Transit TV app categories; a show without one is not listed in the app. */
export const TRANSIT_CATEGORIES = ["drama", "motivation", "business", "cooking", "faith"] as const;
export type TransitCategory = (typeof TRANSIT_CATEGORIES)[number];
export const TRANSIT_CATEGORY_LABELS: Record<TransitCategory, string> = {
  drama: "Drama",
  motivation: "Motivation",
  business: "Business",
  cooking: "Cooking",
  faith: "Faith",
};
export const transitCategoryLabel = (c: string | null): string => (c ? TRANSIT_CATEGORY_LABELS[c as TransitCategory] ?? c : "No category");

export interface Publication {
  series: {
    id: string;
    title: string;
    collection_id: string | null;
    collection_name: string | null;
    /** What the collection allows. */
    collection_destinations: Destination[] | null;
    /** What was chosen for this series; null = the collection's list. */
    chosen_destinations: Destination[] | null;
    /** Where it airs: the chosen list, else the collection's. */
    destinations: Destination[];
    max_rating: string | null;
    show_id: string | null;
    show_status: string | null;
    transit_category: string | null;
  };
  episodes: Array<{
    id: string;
    episode_number: number;
    title: string;
    status: string;
    video_id: string | null;
    video_status: string | null;
    rating: string | null;
    duration_seconds: number | null;
    hls_url: string | null;
    rejection_reason: string | null;
    published_at: string | null;
  }>;
}

export interface ScheduleItem {
  kind: "video" | "ad_break";
  segment: SegmentKind;
  title: string;
  videoId: string | null;
  episodeId: string | null;
  collectionId: string | null;
  blockId: string;
  start: string;
  end: string;
}

export interface GenerateResult {
  dryRun: boolean;
  runId: string | null;
  replaced: number;
  window: { from: string; to: string };
  stats: { episodes: number; adBreaks: number; programSeconds: number; adSeconds: number; identSeconds: number; gapSeconds: number; skippedTooLong?: number };
  warnings: string[];
  items: ScheduleItem[];
  totalItems: number;
  truncated: boolean;
}

export interface ScheduleRun {
  id: string;
  channel_id: string;
  channel_name: string;
  window_start: string;
  window_end: string;
  items: number;
  episodes: number;
  ad_breaks: number;
  gap_seconds: number;
  warnings: string[];
  status: "committed" | "undone";
  created_at: string;
  created_by_name: string | null;
  rows_remaining: number;
}

export const VIDEO_STATUS_TONES: Record<string, Tone> = {
  uploading: "accent",
  processing: "accent",
  ready: "success",
  failed: "live",
  rejected: "live",
};
export const videoStatusTone = (s: string | null | undefined): Tone => (s ? VIDEO_STATUS_TONES[s] ?? "neutral" : "neutral");
