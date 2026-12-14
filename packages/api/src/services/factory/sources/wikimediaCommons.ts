/**
 * Wikimedia Commons adapter (MediaWiki API, File namespace, video only).
 * https://commons.wikimedia.org/w/api.php
 */
import { safeJson } from "../safeFetch";
import {
  stripHtml,
  type DiscoveryPage, type DiscoveryQuery, type DiscoveryResult, type ItemDetail,
  type SourceAdapter, type SourceConfig,
  SourceItemNotFoundError,
} from "./types";

interface Page {
  pageid: number;
  title: string;
  imageinfo?: Array<{
    url: string; mime: string; size: number; width: number; height: number; duration?: number;
    sha1?: string; thumburl?: string; descriptionurl?: string;
    extmetadata?: Record<string, { value: string }>;
  }>;
}

const API = "https://commons.wikimedia.org/w/api.php";

function cleanUrl(u: string): string {
  const url = new URL(u);
  url.search = ""; // drop utm_* tracking params
  return url.toString();
}

function normalize(p: Page): (DiscoveryResult & { _file?: ItemDetail["files"][number] }) | null {
  const ii = p.imageinfo?.[0];
  if (!ii || !/^video\//.test(ii.mime)) return null;
  const em = ii.extmetadata ?? {};
  const v = (k: string) => stripHtml(em[k]?.value);
  const date = v("DateTimeOriginal");
  const year = date && /^\d{4}/.test(date) ? Number(date.slice(0, 4)) : null;
  const restrictions = v("Restrictions");
  const height = ii.height || null;
  const quality = height ? (height >= 1080 ? 85 : height >= 720 ? 70 : height >= 480 ? 55 : 35) + 5 : 35;
  return {
    sourceSlug: "wikimedia-commons",
    sourceIdentifier: p.title,
    sourceUrl: ii.descriptionurl ?? `https://commons.wikimedia.org/wiki/${encodeURIComponent(p.title.replace(/ /g, "_"))}`,
    title: v("ObjectName") ?? p.title.replace(/^File:/, "").replace(/\.[a-z0-9]+$/i, ""),
    description: v("ImageDescription"),
    year,
    date,
    creators: [v("Artist")].filter((x): x is string => !!x),
    collections: (v("Categories") ?? "").split("|").filter(Boolean).slice(0, 10),
    subjects: [],
    language: null,
    runtimeSeconds: ii.duration ? Math.round(ii.duration) : null,
    thumbnailUrl: ii.thumburl ?? null,
    licenseUrl: v("LicenseUrl"),
    rights: [v("LicenseShortName"), v("UsageTerms"), restrictions ? `Restrictions: ${restrictions}` : null].filter(Boolean).join(" — ") || null,
    popularity: null,
    raw: { title: p.title, mime: ii.mime, size: ii.size, width: ii.width, height: ii.height, extmetadata: Object.fromEntries(Object.entries(em).map(([k, x]) => [k, stripHtml(x.value)])) },
    _file: {
      name: p.title.replace(/^File:/, ""), format: ii.mime, sizeBytes: ii.size ?? null, md5: null,
      width: ii.width || null, height, durationSeconds: ii.duration ?? null, isOriginal: true, isVideo: true,
      downloadUrl: cleanUrl(ii.url), qualityScore: quality,
    },
  };
}

function params(extra: Record<string, string>): string {
  return new URLSearchParams({
    action: "query", format: "json", prop: "imageinfo", iiprop: "url|size|mime|sha1|extmetadata", iiurlwidth: "480",
    ...extra,
  }).toString();
}

export const wikimediaCommons: SourceAdapter = {
  async search(cfg: SourceConfig, q: DiscoveryQuery): Promise<DiscoveryPage> {
    const rows = Math.min(Math.max(q.rows ?? 25, 1), 50);
    const page = Math.max(q.page ?? 1, 1);
    const term = q.query === "*" ? "film" : q.query;
    const data = await safeJson<{ query?: { searchinfo?: { totalhits: number }; pages?: Record<string, Page> } }>(
      `${API}?${params({
        generator: "search", gsrsearch: `filetype:video ${term}`, gsrnamespace: "6",
        gsrlimit: String(rows), gsroffset: String((page - 1) * rows), gsrinfo: "totalhits",
      })}`,
      cfg.allowedHosts
    );
    const pages = Object.values(data.query?.pages ?? {});
    const results = pages.map(normalize).filter((x): x is NonNullable<ReturnType<typeof normalize>> => !!x)
      .map(({ _file, ...r }) => r)
      .filter((r) => (!q.yearFrom || (r.year ?? 0) >= q.yearFrom) && (!q.yearTo || (r.year ?? 9999) <= q.yearTo));
    return { total: data.query?.searchinfo?.totalhits ?? results.length, page, rows, results };
  },

  async getItem(cfg: SourceConfig, identifier: string): Promise<ItemDetail> {
    if (!/^File:/.test(identifier) || identifier.length > 400) throw new Error("Invalid Commons file title");
    const data = await safeJson<{ query?: { pages?: Record<string, Page> } }>(
      `${API}?${params({ titles: identifier })}`,
      cfg.allowedHosts
    );
    const page = Object.values(data.query?.pages ?? {})[0];
    const n = page ? normalize(page) : null;
    if (!n || !n._file) throw new SourceItemNotFoundError("Video file not found on Wikimedia Commons");
    const { _file, ...base } = n;
    return { ...base, files: [_file] };
  },

  async testConnection(cfg: SourceConfig) {
    const r = await this.search(cfg, { query: "documentary", rows: 1 });
    return { ok: true as const, detail: `search answered, ${r.total.toLocaleString()} matching video files` };
  },
};
