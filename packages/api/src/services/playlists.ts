import { query } from "../config/database";
import { positionAt, type PlaylistEntry, type PlaylistPosition } from "./playlistClock";

export interface ChannelPlaylist {
  channelId: string;
  startedAtMs: number;
  breakSeconds: number;
  entries: PlaylistEntry[];
}

/**
 * Load the playlists of the given playlist channels (all of them when no ids
 * are passed). Only videos that are ready to play are included, in order.
 */
export async function loadPlaylists(channelIds?: string[]): Promise<Map<string, ChannelPlaylist>> {
  const out = new Map<string, ChannelPlaylist>();
  if (channelIds && channelIds.length === 0) return out;
  const { rows } = await query<{
    channel_id: string;
    playlist_started_at: Date | null;
    playlist_break_seconds: number;
    video_id: string | null;
    title: string | null;
    duration_seconds: number | null;
    hls_url: string | null;
    youtube_video_id: string | null;
    thumbnail_url: string | null;
  }>(
    `SELECT c.id AS channel_id, c.playlist_started_at, c.playlist_break_seconds,
            v.id AS video_id, v.title, v.duration_seconds, v.hls_url, v.youtube_video_id, v.thumbnail_url
       FROM channels c
       LEFT JOIN channel_playlist_items p ON p.channel_id = c.id
       LEFT JOIN videos v ON v.id = p.video_id AND v.status = 'ready'
      WHERE c.mode = 'playlist' AND c.suspended_at IS NULL AND ($1::uuid[] IS NULL OR c.id = ANY($1::uuid[]))
      ORDER BY c.id, p.position, p.created_at`,
    [channelIds ?? null]
  );
  for (const r of rows) {
    let pl = out.get(r.channel_id);
    if (!pl) {
      pl = {
        channelId: r.channel_id,
        startedAtMs: r.playlist_started_at ? new Date(r.playlist_started_at).getTime() : Date.now(),
        breakSeconds: r.playlist_break_seconds ?? 0,
        entries: [],
      };
      out.set(r.channel_id, pl);
    }
    if (r.video_id) {
      pl.entries.push({
        videoId: r.video_id,
        title: r.title ?? "Untitled",
        durationSeconds: r.duration_seconds ?? 0,
        hlsUrl: r.hls_url,
        youtubeVideoId: r.youtube_video_id,
        thumbnail: r.thumbnail_url,
      });
    }
  }
  return out;
}

/** What a playlist channel is showing right now, or null (not a playlist channel / empty). */
export async function playlistNow(channelId: string, nowMs = Date.now()): Promise<PlaylistPosition | null> {
  const pl = (await loadPlaylists([channelId])).get(channelId);
  return pl ? positionAt(pl.entries, pl.breakSeconds, pl.startedAtMs, nowMs) : null;
}

/** The title to show for a position: during a break, what is coming up. */
export const positionTitle = (p: PlaylistPosition): string => (p.kind === "break" ? p.next.title : p.entry.title);
