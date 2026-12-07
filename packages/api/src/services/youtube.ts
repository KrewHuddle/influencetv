import { env } from "../config/env";
import { query } from "../config/database";
import { badRequest } from "../middleware/errorHandler";

/**
 * YouTube lookups for the channel library import.
 *
 * Metadata only. Videos are played through YouTube's embedded player; nothing
 * here downloads or re-streams a video.
 *
 * With YOUTUBE_API_KEY set, any video, playlist or channel link resolves, with
 * durations. Without it, a single video link still resolves through YouTube's
 * public oEmbed endpoint, but there is no duration (the caller supplies one)
 * and playlist / channel links are refused.
 */

export interface YouTubeVideoInfo {
  youtubeVideoId: string;
  title: string;
  channelTitle: string | null;
  thumbnailUrl: string | null;
  /** null when unknown (no API key). 0 is never returned. */
  durationSeconds: number | null;
  /** Portrait (taller than wide), e.g. a Short. null when YouTube didn't say. */
  vertical: boolean | null;
  /** false when the owner disabled embedding, or it is private / a live event. */
  embeddable: boolean;
  reason?: string;
}

import {
  isYouTubeVideoId,
  parseIsoDuration,
  parseYouTubeLink as parseLink,
  YouTubeLinkError,
  type ParsedYouTubeLink,
} from "./youtubeLinks";

export { isYouTubeVideoId, parseIsoDuration };
export type { ParsedYouTubeLink };

const API = "https://www.googleapis.com/youtube/v3";
const MAX_LIST = 200;
export const hasYouTubeApiKey = (): boolean => Boolean(env.YOUTUBE_API_KEY);

/** parseLink, with a bad link reported to the client as a 400. */
export function parseYouTubeLink(input: string): ParsedYouTubeLink {
  try {
    return parseLink(input);
  } catch (err) {
    if (err instanceof YouTubeLinkError) throw badRequest(err.message);
    throw err;
  }
}

async function apiGet<T>(path: string, params: Record<string, string>): Promise<T> {
  const qs = new URLSearchParams({ ...params, key: env.YOUTUBE_API_KEY ?? "" });
  const res = await fetch(`${API}/${path}?${qs.toString()}`, {
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    // Never echo the response body: quota / key errors can include the key.
    if (res.status === 403) throw badRequest("YouTube lookups are unavailable right now (daily limit or key problem)");
    if (res.status === 404) throw badRequest("YouTube couldn't find that");
    throw badRequest("YouTube lookup failed, try again");
  }
  return (await res.json()) as T;
}

interface ApiVideo {
  id: string;
  snippet?: {
    title?: string;
    channelTitle?: string;
    liveBroadcastContent?: string;
    thumbnails?: Record<string, { url?: string } | undefined>;
  };
  contentDetails?: { duration?: string };
  status?: { embeddable?: boolean; privacyStatus?: string };
  // Only present because the request passes maxWidth/maxHeight: the embed is
  // sized to the video's own aspect ratio, which is how we learn its shape.
  player?: { embedWidth?: string | number; embedHeight?: string | number };
}

function isVertical(v: ApiVideo): boolean | null {
  const w = Number(v.player?.embedWidth);
  const h = Number(v.player?.embedHeight);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null;
  return h > w;
}

function bestThumb(t: Record<string, { url?: string } | undefined> | undefined): string | null {
  return t?.maxres?.url ?? t?.standard?.url ?? t?.high?.url ?? t?.medium?.url ?? t?.default?.url ?? null;
}

function toInfo(v: ApiVideo): YouTubeVideoInfo {
  const durationSeconds = parseIsoDuration(v.contentDetails?.duration);
  const live = v.snippet?.liveBroadcastContent && v.snippet.liveBroadcastContent !== "none";
  let reason: string | undefined;
  if (v.status?.privacyStatus === "private") reason = "Private video";
  else if (v.status?.embeddable === false) reason = "Owner has turned off playback on other sites";
  else if (live || durationSeconds === 0) reason = "Live or upcoming broadcast";
  return {
    youtubeVideoId: v.id,
    title: v.snippet?.title ?? "Untitled",
    channelTitle: v.snippet?.channelTitle ?? null,
    thumbnailUrl: bestThumb(v.snippet?.thumbnails),
    durationSeconds: durationSeconds || null,
    vertical: isVertical(v),
    embeddable: !reason,
    reason,
  };
}

/** Details for up to MAX_LIST ids, in the order given. Needs the API key. */
export async function fetchVideos(ids: string[]): Promise<YouTubeVideoInfo[]> {
  const unique = [...new Set(ids.filter(isYouTubeVideoId))].slice(0, MAX_LIST);
  const byId = new Map<string, YouTubeVideoInfo>();
  for (let i = 0; i < unique.length; i += 50) {
    const data = await apiGet<{ items?: ApiVideo[] }>("videos", {
      part: "snippet,contentDetails,status,player",
      id: unique.slice(i, i + 50).join(","),
      maxResults: "50",
      maxWidth: "640",
      maxHeight: "640",
    });
    for (const v of data.items ?? []) byId.set(v.id, toInfo(v));
  }
  return unique.map((id) => byId.get(id)).filter((v): v is YouTubeVideoInfo => Boolean(v));
}

/** Single video without an API key: title, channel and thumbnail only. */
async function fetchVideoViaOEmbed(videoId: string): Promise<YouTubeVideoInfo> {
  const res = await fetch(
    `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(
      `https://www.youtube.com/watch?v=${videoId}`
    )}`,
    { signal: AbortSignal.timeout(10_000) }
  );
  if (res.status === 401 || res.status === 403) {
    return {
      youtubeVideoId: videoId, title: "Unavailable", channelTitle: null, thumbnailUrl: null,
      durationSeconds: null, vertical: null, embeddable: false,
      reason: "Owner has turned off playback on other sites",
    };
  }
  if (!res.ok) throw badRequest("YouTube couldn't find that video");
  const d = (await res.json()) as { title?: string; author_name?: string; thumbnail_url?: string };
  return {
    youtubeVideoId: videoId,
    title: d.title ?? "Untitled",
    channelTitle: d.author_name ?? null,
    thumbnailUrl: d.thumbnail_url ?? null,
    durationSeconds: null,
    vertical: null,
    embeddable: true,
  };
}

async function listPlaylistVideoIds(playlistId: string): Promise<string[]> {
  const ids: string[] = [];
  let pageToken: string | undefined;
  do {
    const data = await apiGet<{
      items?: Array<{ contentDetails?: { videoId?: string } }>;
      nextPageToken?: string;
    }>("playlistItems", {
      part: "contentDetails",
      playlistId,
      maxResults: "50",
      ...(pageToken ? { pageToken } : {}),
    });
    for (const it of data.items ?? []) {
      if (it.contentDetails?.videoId) ids.push(it.contentDetails.videoId);
    }
    pageToken = data.nextPageToken;
  } while (pageToken && ids.length < MAX_LIST);
  return ids.slice(0, MAX_LIST);
}

async function uploadsPlaylistFor(
  link: Extract<ParsedYouTubeLink, { kind: "channel" }>
): Promise<{ playlistId: string; title: string | null }> {
  const params: Record<string, string> = { part: "contentDetails,snippet" };
  if (link.channelId) params.id = link.channelId;
  else if (link.handle) params.forHandle = link.handle;
  else if (link.username) params.forUsername = link.username;
  const data = await apiGet<{
    items?: Array<{
      snippet?: { title?: string };
      contentDetails?: { relatedPlaylists?: { uploads?: string } };
    }>;
  }>("channels", params);
  const ch = data.items?.[0];
  const playlistId = ch?.contentDetails?.relatedPlaylists?.uploads;
  if (!playlistId) throw badRequest("YouTube couldn't find that channel");
  return { playlistId, title: ch?.snippet?.title ?? null };
}

export interface YouTubeLookup {
  kind: "video" | "playlist" | "channel";
  /** Channel name for a channel link. */
  sourceTitle: string | null;
  videos: YouTubeVideoInfo[];
  /** True when the list was cut off at MAX_LIST. */
  truncated: boolean;
}

/** Resolve a pasted link to the videos it points at (newest first for channels). */
export async function lookupYouTubeLink(input: string): Promise<YouTubeLookup> {
  const link = parseYouTubeLink(input);

  if (link.kind === "video") {
    const videos = hasYouTubeApiKey()
      ? await fetchVideos([link.videoId])
      : [await fetchVideoViaOEmbed(link.videoId)];
    if (videos.length === 0) throw badRequest("YouTube couldn't find that video");
    return { kind: "video", sourceTitle: null, videos, truncated: false };
  }

  if (!hasYouTubeApiKey()) {
    throw badRequest(
      "Playlist and channel links need a YouTube API key on the server. Single video links work now."
    );
  }

  let playlistId: string;
  let sourceTitle: string | null = null;
  if (link.kind === "playlist") {
    playlistId = link.playlistId;
  } else {
    const uploads = await uploadsPlaylistFor(link);
    playlistId = uploads.playlistId;
    sourceTitle = uploads.title;
  }
  const ids = await listPlaylistVideoIds(playlistId);
  if (ids.length === 0) throw badRequest("No public videos found at that link");
  return {
    kind: link.kind,
    sourceTitle,
    videos: await fetchVideos(ids),
    truncated: ids.length >= MAX_LIST,
  };
}

/** Re-resolve chosen ids at import time, so the client can't supply metadata. */
export async function resolveForImport(ids: string[]): Promise<YouTubeVideoInfo[]> {
  if (hasYouTubeApiKey()) return fetchVideos(ids);
  const unique = [...new Set(ids.filter(isYouTubeVideoId))].slice(0, 10);
  return Promise.all(unique.map(fetchVideoViaOEmbed));
}

/**
 * Fill in the shape of YouTube titles imported before it was recorded.
 * Safe to run repeatedly; does nothing without an API key or when none are
 * missing. Returns how many rows it settled.
 */
export async function backfillYouTubeOrientation(): Promise<number> {
  if (!hasYouTubeApiKey()) return 0;
  const { rows } = await query<{ youtube_video_id: string }>(
    `SELECT DISTINCT youtube_video_id FROM videos
     WHERE youtube_video_id IS NOT NULL AND is_vertical IS NULL LIMIT 1000`
  );
  let settled = 0;
  for (let i = 0; i < rows.length; i += MAX_LIST) {
    const infos = await fetchVideos(rows.slice(i, i + MAX_LIST).map((r) => r.youtube_video_id));
    for (const v of infos) {
      if (v.vertical === null) continue;
      await query("UPDATE videos SET is_vertical = $1 WHERE youtube_video_id = $2 AND is_vertical IS NULL", [
        v.vertical,
        v.youtubeVideoId,
      ]);
      settled++;
    }
  }
  return settled;
}
