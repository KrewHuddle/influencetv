import { query, transaction } from "../config/database";
import { logger } from "../config/logger";
import { videoChannelPublic } from "./channelStatus";

// Automatic playlist channels (Transit TV): the playlist is every ready video
// of the channel's length range, network-wide. New videos join at the end of
// the loop; videos that stop qualifying (deleted, hidden, re-cut, made
// Premium, their channel suspended) leave it. Run hourly and on start.

// The channel a video belongs to (as On Demand works it out).
const CHANNEL_OF = `COALESCE(v.channel_id, (
  SELECT cm.channel_id FROM channel_members cm
  WHERE cm.user_id = v.creator_id ORDER BY cm.created_at LIMIT 1))`;

const QUALIFIES = `
  v.status = 'ready'
  AND v.duration_seconds BETWEEN c.auto_min_seconds AND c.auto_max_seconds
  AND NOT v.is_premium AND NOT v.is_patron_exclusive
  AND (v.hls_url IS NOT NULL OR v.youtube_video_id IS NOT NULL)
  -- not an advertiser's spot
  AND NOT EXISTS (SELECT 1 FROM ad_campaigns ac WHERE ac.video_id = v.id)
  AND ${videoChannelPublic(CHANNEL_OF)}`;

/** Bring one automatic channel's playlist up to date. Returns { added, removed }. */
export async function syncAutoPlaylist(channelId: string): Promise<{ added: number; removed: number }> {
  return transaction(async (c) => {
    // One sync per channel at a time.
    const lock = await c.query<{ id: string }>(
      "SELECT id FROM channels WHERE id = $1 AND auto_min_seconds IS NOT NULL FOR UPDATE SKIP LOCKED",
      [channelId]
    );
    if (!lock.rows[0]) return { added: 0, removed: 0 };
    const removed = await c.query(
      `DELETE FROM channel_playlist_items p
        USING channels c
        WHERE p.channel_id = $1 AND c.id = p.channel_id
          AND NOT EXISTS (SELECT 1 FROM videos v WHERE v.id = p.video_id AND ${QUALIFIES})`,
      [channelId]
    );
    // New ones go at the end, a show's episodes together and in order.
    const added = await c.query(
      `INSERT INTO channel_playlist_items (channel_id, video_id, position)
       SELECT $1, x.id,
              (SELECT COALESCE(MAX(position), 0) FROM channel_playlist_items WHERE channel_id = $1) + x.n
         FROM (
           SELECT v.id, ROW_NUMBER() OVER (
                    ORDER BY v.show_id NULLS LAST, se.number NULLS LAST, v.episode_number NULLS LAST,
                             COALESCE(v.published_at, v.created_at), v.id) AS n
             FROM videos v
             CROSS JOIN channels c
             LEFT JOIN show_seasons se ON se.id = v.season_id
            WHERE c.id = $1 AND ${QUALIFIES}
              AND NOT EXISTS (SELECT 1 FROM channel_playlist_items p WHERE p.channel_id = $1 AND p.video_id = v.id)
         ) x`,
      [channelId]
    );
    return { added: added.rowCount ?? 0, removed: removed.rowCount ?? 0 };
  });
}

/** Every automatic channel. */
export async function syncAllAutoPlaylists(): Promise<{ added: number; removed: number }> {
  const { rows } = await query<{ id: string }>("SELECT id FROM channels WHERE auto_min_seconds IS NOT NULL");
  const total = { added: 0, removed: 0 };
  for (const r of rows) {
    try {
      const n = await syncAutoPlaylist(r.id);
      total.added += n.added;
      total.removed += n.removed;
    } catch (err) {
      logger.warn({ channelId: r.id, err: (err as Error).message }, "automatic playlist sync failed");
    }
  }
  return total;
}
