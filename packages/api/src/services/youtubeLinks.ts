/**
 * Pure helpers for reading YouTube links and durations. No config or network
 * imports, so they are cheap to unit test.
 */

/** A pasted link that is not a usable YouTube link. The message is user-facing. */
export class YouTubeLinkError extends Error {}

export type ParsedYouTubeLink =
  | { kind: "video"; videoId: string }
  | { kind: "playlist"; playlistId: string }
  | { kind: "channel"; channelId?: string; handle?: string; username?: string };

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;


export function isYouTubeVideoId(id: unknown): id is string {
  return typeof id === "string" && VIDEO_ID.test(id);
}

/** Understands watch, youtu.be, shorts, live, embed, playlist and channel links. */
export function parseYouTubeLink(input: string): ParsedYouTubeLink {
  const raw = input.trim();
  if (VIDEO_ID.test(raw)) return { kind: "video", videoId: raw };

  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    throw new YouTubeLinkError("That doesn't look like a YouTube link");
  }
  const host = url.hostname.replace(/^(www\.|m\.|music\.)/, "").toLowerCase();
  const parts = url.pathname.split("/").filter(Boolean);

  if (host === "youtu.be") {
    if (VIDEO_ID.test(parts[0] ?? "")) return { kind: "video", videoId: parts[0] };
    throw new YouTubeLinkError("That doesn't look like a YouTube link");
  }
  if (host !== "youtube.com" && host !== "youtube-nocookie.com") {
    throw new YouTubeLinkError("Only YouTube links can be imported");
  }

  const v = url.searchParams.get("v");
  if (parts[0] === "watch" && v && VIDEO_ID.test(v)) return { kind: "video", videoId: v };
  if (["shorts", "live", "embed", "v"].includes(parts[0]) && VIDEO_ID.test(parts[1] ?? "")) {
    return { kind: "video", videoId: parts[1] };
  }
  const list = url.searchParams.get("list");
  if (parts[0] === "playlist" && list) return { kind: "playlist", playlistId: list };

  if (parts[0]?.startsWith("@")) return { kind: "channel", handle: parts[0] };
  if (parts[0] === "channel" && parts[1]) return { kind: "channel", channelId: parts[1] };
  if (parts[0] === "user" && parts[1]) return { kind: "channel", username: parts[1] };
  if (parts[0] === "c" && parts[1]) return { kind: "channel", handle: `@${parts[1]}` };

  throw new YouTubeLinkError("Paste a link to a YouTube video, playlist or channel");
}

/** ISO-8601 duration (PT1H2M3S) → seconds. */
export function parseIsoDuration(iso: string | undefined): number {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(iso ?? "");
  if (!m) return 0;
  const [, d, h, min, s] = m;
  return Number(d ?? 0) * 86400 + Number(h ?? 0) * 3600 + Number(min ?? 0) * 60 + Number(s ?? 0);
}
