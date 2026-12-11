import type { MetadataRoute } from "next";
import { get } from "@/lib/server";
import type { Browse } from "@/lib/types";

export const revalidate = 3600;

/** Every show page and its episodes, so search engines find them. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = "https://gettransittv.com";
  const out: MetadataRoute.Sitemap = [
    { url: base, changeFrequency: "daily", priority: 1 },
    { url: `${base}/browse`, changeFrequency: "daily" },
  ];
  for (let page = 1; page <= 20; page++) {
    const d = await get<Browse>(`/api/transit/browse?page=${page}`, 3600);
    if (!d) break;
    for (const s of d.shows) {
      out.push({ url: `${base}/drama/${s.slug}`, changeFrequency: "weekly" });
      for (let n = 1; n <= s.episode_count; n++) out.push({ url: `${base}/watch/${s.slug}/episode-${n}`, changeFrequency: "monthly", priority: 0.4 });
    }
    if (page >= d.pages) break;
  }
  return out;
}
