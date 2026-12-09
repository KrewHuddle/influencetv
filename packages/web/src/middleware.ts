import { NextResponse, type NextRequest } from "next/server";

// The embed (/embed/<channel>) may only be shown inside the channel owner's
// own websites, the ones they list in their studio. Browsers enforce this
// through the Content-Security-Policy frame-ancestors rule.
export async function middleware(req: NextRequest) {
  const slug = req.nextUrl.pathname.split("/")[2] ?? "";
  let domains: string[] = [];
  if (/^[a-z0-9-]{1,120}$/.test(slug)) {
    const api = process.env.NEXT_PUBLIC_API_URL || req.nextUrl.origin;
    try {
      const r = await fetch(`${api}/api/whitelabel/embed/${slug}/frame`, { next: { revalidate: 60 } });
      if (r.ok) domains = ((await r.json()) as { data?: { domains?: string[] } }).data?.domains ?? [];
    } catch {
      // can't check: only this site may frame it
    }
  }
  const allowed = domains
    .filter((d) => /^[a-z0-9.-]+$/.test(d))
    .flatMap((d) => [`https://${d}`, `https://*.${d}`]);
  const res = NextResponse.next();
  res.headers.set("Content-Security-Policy", `frame-ancestors 'self' ${allowed.join(" ")}`.trim());
  return res;
}

export const config = { matcher: "/embed/:path*" };
