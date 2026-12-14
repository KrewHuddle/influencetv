import type { MetadataRoute } from "next";
import { API_URL } from "@/lib/constants";

const SITE = "https://influencetvnetwork.com";

// Rebuilt at most once an hour.
export const revalidate = 3600;

const PAGES = ["", "/live", "/browse", "/transit", "/news", "/shop", "/community", "/training", "/plans", "/partners", "/get-on-influence", "/submit", "/carriage-agreement", "/content-standards", "/advertise", "/terms", "/privacy"];

async function list<T>(path: string): Promise<T[]> {
  try {
    const r = await fetch(`${API_URL || SITE}${path}`, { next: { revalidate } });
    if (!r.ok) return [];
    const data = ((await r.json()) as { data?: unknown }).data;
    if (Array.isArray(data)) return data as T[];
    const channels = (data as { channels?: T[] } | null)?.channels;
    return Array.isArray(channels) ? channels : [];
  } catch {
    return [];
  }
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const [channels, shows] = await Promise.all([
    list<{ slug: string }>("/api/channels"),
    list<{ slug: string; updated_at?: string }>("/api/shows?limit=100"),
  ]);
  return [
    ...PAGES.map((p) => ({ url: `${SITE}${p}`, changeFrequency: "daily" as const, priority: p ? 0.7 : 1 })),
    ...channels.map((c) => ({ url: `${SITE}/live/${c.slug}`, changeFrequency: "hourly" as const, priority: 0.8 })),
    ...shows.map((s) => ({
      url: `${SITE}/shows/${s.slug}`,
      lastModified: s.updated_at ? new Date(s.updated_at) : undefined,
      changeFrequency: "weekly" as const,
      priority: 0.6,
    })),
  ];
}
