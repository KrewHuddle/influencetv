/**
 * Internet Archive adapter.
 * Search:   https://archive.org/advancedsearch.php
 * Metadata: https://archive.org/metadata/{identifier}
 * Download: https://archive.org/download/{identifier}/{filename}
 * Filenames always come from the item's metadata file list — never invented.
 */
import { safeJson } from "../safeFetch";
import {
  asArray, looksLikeVideo, parseRuntime, scoreFile,
  type DiscoveryPage, type DiscoveryQuery, type DiscoveryResult, type ItemDetail,
  type SourceAdapter, type SourceConfig, type SourceFile,
  SourceItemNotFoundError,
} from "./types";

const FIELDS = [
  "identifier", "title", "description", "year", "date", "creator", "collection",
  "subject", "licenseurl", "rights", "runtime", "downloads", "language",
];

export const IA_IDENTIFIER_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,200}$/;

export function buildIaQuery(q: DiscoveryQuery): string {
  const parts = ["mediatype:movies"];
  const text = q.query.trim();
  if (text && text !== "*") parts.push(`(${text})`);
  if (q.collection) parts.push(`collection:(${q.collection.replace(/[^A-Za-z0-9_.-]/g, "")})`);
  if (q.yearFrom || q.yearTo) parts.push(`year:[${q.yearFrom ?? 1880} TO ${q.yearTo ?? 2100}]`);
  if (q.language) parts.push(`language:(${q.language.replace(/[^A-Za-z ]/g, "")})`);
  return parts.join(" AND ");
}

function iaText(v: unknown): string | null {
  const a = asArray(v);
  return a.length ? a.join("\n") : null;
}

export function normalizeIaDoc(doc: Record<string, unknown>): DiscoveryResult {
  const id = String(doc.identifier);
  const yearRaw = doc.year ?? (typeof doc.date === "string" ? doc.date.slice(0, 4) : null);
  const year = yearRaw != null && /^\d{4}$/.test(String(yearRaw)) ? Number(yearRaw) : null;
  return {
    sourceSlug: "internet-archive",
    sourceIdentifier: id,
    sourceUrl: `https://archive.org/details/${encodeURIComponent(id)}`,
    title: iaText(doc.title)?.split("\n")[0] ?? id,
    description: iaText(doc.description),
    year,
    date: typeof doc.date === "string" ? doc.date : null,
    creators: asArray(doc.creator),
    collections: asArray(doc.collection),
    subjects: asArray(doc.subject).flatMap((s) => s.split(/;\s*/)).filter(Boolean).slice(0, 30),
    language: iaText(doc.language),
    runtimeSeconds: parseRuntime(doc.runtime),
    thumbnailUrl: `https://archive.org/services/img/${encodeURIComponent(id)}`,
    licenseUrl: iaText(doc.licenseurl),
    rights: iaText(doc.rights),
    popularity: typeof doc.downloads === "number" ? doc.downloads : null,
    raw: doc,
  };
}

export function iaDownloadUrl(identifier: string, filename: string): string {
  return `https://archive.org/download/${encodeURIComponent(identifier)}/${filename.split("/").map(encodeURIComponent).join("/")}`;
}

interface IaFile {
  name: string; format?: string; size?: string; md5?: string; source?: string;
  length?: string; width?: string; height?: string;
}

export function normalizeIaFiles(identifier: string, files: IaFile[]): SourceFile[] {
  return files
    .filter((f) => f.name && !f.name.endsWith("/"))
    .map((f) => {
      const isVideo = looksLikeVideo(f.name, f.format) && !/thumb/i.test(f.format ?? "");
      const height = f.height ? Number(f.height) || null : null;
      const sizeBytes = f.size ? Number(f.size) || null : null;
      const isOriginal = f.source === "original";
      return {
        name: f.name,
        format: f.format ?? null,
        sizeBytes,
        md5: f.md5 && /^[a-f0-9]{32}$/i.test(f.md5) ? f.md5.toLowerCase() : null,
        width: f.width ? Number(f.width) || null : null,
        height,
        durationSeconds: parseRuntime(f.length),
        isOriginal,
        isVideo,
        downloadUrl: iaDownloadUrl(identifier, f.name),
        qualityScore: isVideo ? scoreFile({ height, isOriginal, sizeBytes }) : 0,
      };
    })
    .sort((a, b) => Number(b.isVideo) - Number(a.isVideo) || b.qualityScore - a.qualityScore || (b.sizeBytes ?? 0) - (a.sizeBytes ?? 0));
}

export const internetArchive: SourceAdapter = {
  async search(cfg: SourceConfig, q: DiscoveryQuery): Promise<DiscoveryPage> {
    const rows = Math.min(Math.max(q.rows ?? 25, 1), 100);
    const page = Math.max(q.page ?? 1, 1);
    const params = new URLSearchParams({ q: buildIaQuery(q), rows: String(rows), page: String(page), output: "json" });
    FIELDS.forEach((f) => params.append("fl[]", f));
    const sort = { downloads: "downloads desc", year_asc: "year asc", year_desc: "year desc", relevance: "" }[q.sort ?? "relevance"];
    if (sort) params.append("sort[]", sort);
    const data = await safeJson<{ response: { numFound: number; docs: Record<string, unknown>[] } }>(
      `https://archive.org/advancedsearch.php?${params}`,
      cfg.allowedHosts
    );
    return {
      total: data.response.numFound,
      page,
      rows,
      results: data.response.docs.filter((d) => d.identifier).map(normalizeIaDoc),
    };
  },

  async getItem(cfg: SourceConfig, identifier: string): Promise<ItemDetail> {
    if (!IA_IDENTIFIER_RE.test(identifier)) throw new Error("Invalid Internet Archive identifier");
    const data = await safeJson<{ metadata?: Record<string, unknown>; files?: IaFile[]; is_dark?: boolean }>(
      `https://archive.org/metadata/${encodeURIComponent(identifier)}`,
      cfg.allowedHosts
    );
    if (!data.metadata || !data.metadata.identifier) throw new SourceItemNotFoundError("Item not found on Internet Archive");
    if (data.is_dark) throw new Error("Item is not publicly available");
    const base = normalizeIaDoc(data.metadata);
    const files = normalizeIaFiles(identifier, data.files ?? []);
    const bestVideo = files.find((f) => f.isVideo);
    return { ...base, runtimeSeconds: base.runtimeSeconds ?? (bestVideo?.durationSeconds ? Math.round(bestVideo.durationSeconds) : null), files };
  },

  async testConnection(cfg: SourceConfig) {
    const r = await this.search(cfg, { query: "*", collection: "feature_films", rows: 1 });
    return { ok: true as const, detail: `feature_films reachable, ${r.total.toLocaleString()} items` };
  },
};
