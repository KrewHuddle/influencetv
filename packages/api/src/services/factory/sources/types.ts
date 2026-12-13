/** Common shapes every source adapter normalises into. All remote text is untrusted data. */

export interface SourceConfig {
  id: string;
  slug: string;
  name: string;
  adapter: string;
  allowedHosts: string[];
  reliabilityScore: number;
  apiKeyRef: string | null;
}

export interface DiscoveryQuery {
  query: string;
  collection?: string | null;
  yearFrom?: number | null;
  yearTo?: number | null;
  language?: string | null;
  page?: number;
  rows?: number;
  sort?: "relevance" | "downloads" | "year_asc" | "year_desc";
}

export interface DiscoveryResult {
  sourceSlug: string;
  sourceIdentifier: string;
  sourceUrl: string;
  title: string;
  description: string | null;
  year: number | null;
  date: string | null;
  creators: string[];
  collections: string[];
  subjects: string[];
  language: string | null;
  runtimeSeconds: number | null;
  thumbnailUrl: string | null;
  licenseUrl: string | null;
  rights: string | null;
  popularity: number | null;
  usGovernment?: boolean;
  raw: Record<string, unknown>;
}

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
  /** 0-100, higher is better. */
  qualityScore: number;
}

export interface ItemDetail extends DiscoveryResult {
  files: SourceFile[];
}

export interface DiscoveryPage {
  total: number;
  page: number;
  rows: number;
  results: DiscoveryResult[];
}

export interface SourceAdapter {
  search(cfg: SourceConfig, q: DiscoveryQuery): Promise<DiscoveryPage>;
  getItem(cfg: SourceConfig, identifier: string): Promise<ItemDetail>;
  /** Cheap live call proving the API answers. */
  testConnection(cfg: SourceConfig): Promise<{ ok: true; detail: string }>;
}

const VIDEO_EXT = /\.(mp4|m4v|mkv|webm|ogv|ogg|avi|mov|mpe?g|mpg|wmv|flv|ts|m2ts|vob)$/i;
export function looksLikeVideo(name: string, format?: string | null): boolean {
  if (VIDEO_EXT.test(name)) return true;
  return /mpeg|h\.?264|matroska|ogg video|quicktime|cinepack|divx|avi|webm|windows media/i.test(format ?? "");
}

/** Quality score from resolution, with a small bump for originals. */
export function scoreFile(f: { height: number | null; isOriginal: boolean; sizeBytes: number | null }): number {
  const h = f.height ?? 0;
  let s = h >= 2160 ? 95 : h >= 1080 ? 85 : h >= 720 ? 70 : h >= 480 ? 55 : h >= 360 ? 40 : h > 0 ? 25 : 30;
  if (f.isOriginal) s += 5;
  return Math.min(100, s);
}

/** "1:40:23", "100 minutes", "01:12", "5568.9" → seconds. */
export function parseRuntime(v: unknown): number | null {
  if (v == null) return null;
  const s = String(Array.isArray(v) ? v[0] : v).trim().toLowerCase();
  if (!s) return null;
  if (/^\d+(\.\d+)?$/.test(s)) return Math.round(Number(s));
  const hms = /^(\d+):(\d{1,2})(?::(\d{1,2}))?/.exec(s);
  if (hms) {
    const [a, b, c] = [hms[1], hms[2], hms[3]].map((x) => (x ? Number(x) : 0));
    return hms[3] !== undefined ? a * 3600 + b * 60 + c : a * 60 + b;
  }
  const mins = /(\d+(?:\.\d+)?)\s*(min|minutes|m\b)/.exec(s);
  const hrs = /(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours)\b/.exec(s);
  if (mins || hrs) return Math.round((hrs ? Number(hrs[1]) * 3600 : 0) + (mins ? Number(mins[1]) * 60 : 0));
  return null;
}

export function asArray(v: unknown): string[] {
  if (v == null) return [];
  return (Array.isArray(v) ? v : [v]).map((x) => String(x)).filter(Boolean);
}

export function stripHtml(v: unknown): string | null {
  if (v == null || v === "") return null;
  const s = typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : JSON.stringify(v);
  return s.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim() || null;
}

/** Rough micro-episode yield at ~5 minutes each, keeping ~85% of runtime. */
export function estimateMicroEpisodes(runtimeSeconds: number | null): number | null {
  if (!runtimeSeconds || runtimeSeconds < 120) return null;
  return Math.max(1, Math.round((runtimeSeconds * 0.85) / 300));
}

/** Thrown by adapters when the source has no such item (maps to HTTP 404). */
export class SourceItemNotFoundError extends Error {}
