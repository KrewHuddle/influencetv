import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  return { rules: [{ userAgent: "*", allow: "/", disallow: ["/wallet", "/login", "/my-list"] }], sitemap: "https://gettransittv.com/sitemap.xml" };
}
