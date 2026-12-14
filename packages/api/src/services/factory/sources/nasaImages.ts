/**
 * NASA Image and Video Library adapter (no key required).
 * Search: https://images-api.nasa.gov/search?q=…&media_type=video
 * Assets: https://images-api.nasa.gov/asset/{nasa_id}
 */
import { safeJson } from "../safeFetch";
import {
  parseRuntime,
  type DiscoveryPage, type DiscoveryQuery, type DiscoveryResult, type ItemDetail,
  type SourceAdapter, type SourceConfig, type SourceFile,
  SourceItemNotFoundError,
} from "./types";

interface NasaItem {
  href?: string;
  data?: Array<{ nasa_id: string; title?: string; description?: string; date_created?: string; keywords?: string[]; center?: string; photographer?: string; secondary_creator?: string }>;
  links?: Array<{ href: string; render?: string }>;
}

/** NASA returns http:// links with raw spaces — make them https and encoded. */
export function nasaHttps(href: string): string {
  const u = new URL(href.replace(/^http:/, "https:").replace(/ /g, "%20"));
  return u.toString();
}

function normalize(item: NasaItem): DiscoveryResult | null {
  const d = item.data?.[0];
  if (!d?.nasa_id) return null;
  const year = d.date_created ? Number(d.date_created.slice(0, 4)) || null : null;
  const trt = /TRT:?\s*([\d:]+)/i.exec(d.description ?? "");
  const thumb = item.links?.find((l) => l.render === "image")?.href;
  return {
    sourceSlug: "nasa-images",
    sourceIdentifier: d.nasa_id,
    sourceUrl: `https://images.nasa.gov/details/${encodeURIComponent(d.nasa_id)}`,
    title: d.title ?? d.nasa_id,
    description: d.description ?? null,
    year,
    date: d.date_created ?? null,
    creators: [d.center, d.photographer, d.secondary_creator].filter((x): x is string => !!x),
    collections: d.center ? [`NASA ${d.center}`] : [],
    subjects: d.keywords ?? [],
    language: null,
    runtimeSeconds: trt ? parseRuntime(trt[1]) : null,
    thumbnailUrl: thumb ? nasaHttps(thumb) : null,
    licenseUrl: "https://www.nasa.gov/nasa-brand-center/images-and-media/",
    rights: "NASA media guidelines: generally not copyrighted in the US; third-party content and NASA insignia excepted.",
    popularity: null,
    usGovernment: true,
    raw: d as unknown as Record<string, unknown>,
  };
}

const RANK: Record<string, number> = { orig: 90, large: 75, medium: 55, small: 35, mobile: 30, preview: 20 };

export const nasaImages: SourceAdapter = {
  async search(cfg: SourceConfig, q: DiscoveryQuery): Promise<DiscoveryPage> {
    const rows = Math.min(Math.max(q.rows ?? 25, 1), 100);
    const page = Math.max(q.page ?? 1, 1);
    const p = new URLSearchParams({ q: q.query === "*" ? "nasa" : q.query, media_type: "video", page: String(page), page_size: String(rows) });
    if (q.yearFrom) p.set("year_start", String(q.yearFrom));
    if (q.yearTo) p.set("year_end", String(q.yearTo));
    const data = await safeJson<{ collection: { items: NasaItem[]; metadata?: { total_hits?: number } } }>(
      `https://images-api.nasa.gov/search?${p}`,
      cfg.allowedHosts
    );
    return {
      total: data.collection.metadata?.total_hits ?? data.collection.items.length,
      page,
      rows,
      results: data.collection.items.map(normalize).filter((x): x is DiscoveryResult => !!x),
    };
  },

  async getItem(cfg: SourceConfig, identifier: string): Promise<ItemDetail> {
    if (identifier.length > 300 || /[\r\n]/.test(identifier)) throw new Error("Invalid NASA id");
    const search = await safeJson<{ collection: { items: NasaItem[] } }>(
      `https://images-api.nasa.gov/search?${new URLSearchParams({ nasa_id: identifier, media_type: "video" })}`,
      cfg.allowedHosts
    );
    const base = search.collection.items.map(normalize).find((r) => r?.sourceIdentifier === identifier);
    if (!base) throw new SourceItemNotFoundError("Item not found in the NASA library");
    const assets = await safeJson<{ collection: { items: Array<{ href: string }> } }>(
      `https://images-api.nasa.gov/asset/${encodeURIComponent(identifier)}`,
      cfg.allowedHosts
    );
    const files: SourceFile[] = assets.collection.items
      .map((a) => nasaHttps(a.href))
      .filter((u) => /\.(mp4|mov|m4v)$/i.test(new URL(u).pathname))
      .map((u) => {
        const name = decodeURIComponent(new URL(u).pathname.split("/").pop() ?? "");
        const variant = /~([a-z]+)\.[a-z0-9]+$/i.exec(name)?.[1]?.toLowerCase() ?? "";
        return {
          name, format: name.split(".").pop()?.toUpperCase() ?? null, sizeBytes: null, md5: null,
          width: null, height: null, durationSeconds: null, isOriginal: variant === "orig", isVideo: true,
          downloadUrl: u, qualityScore: RANK[variant] ?? 40,
        };
      })
      .sort((a, b) => b.qualityScore - a.qualityScore);
    return { ...base, files };
  },

  async testConnection(cfg: SourceConfig) {
    const r = await this.search(cfg, { query: "apollo", rows: 1 });
    return { ok: true as const, detail: `search answered, ${r.total} Apollo videos` };
  },
};
