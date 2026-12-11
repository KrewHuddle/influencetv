import "server-only";

// Server-side reads from the Influence TV API (cached briefly), for pages
// search engines and link previews can read.
const API_ORIGIN = process.env.API_ORIGIN || "https://app.influencetvnetwork.com";

export async function get<T>(path: string, revalidate = 60): Promise<T | null> {
  try {
    const res = await fetch(`${API_ORIGIN}${path}`, { next: { revalidate } });
    if (!res.ok) return null;
    const body = (await res.json()) as { data: T | null };
    return body.data;
  } catch {
    return null;
  }
}
