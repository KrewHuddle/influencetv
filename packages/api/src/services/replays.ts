import { readdir, stat, unlink } from "fs/promises";
import { join } from "path";
import { query } from "../config/database";
import { buckets } from "../config/storage";
import { uploadFile } from "../utils/s3";
import { enqueueTranscode } from "../config/queue";
import { logger } from "../config/logger";

/**
 * Replays of live shopping shows. nginx records every live feed and drops the
 * finished file in the spool (streaming/apex-replay-done.sh). Here, on the
 * streaming server, recordings that overlap a Haggle TV show become a video
 * (processed like any upload) linked to the show; the rest are deleted.
 */
const SPOOL = process.env.REPLAY_SPOOL_DIR ?? "/var/rec/done";
const MIN_BYTES = 2 * 1024 * 1024;

export async function ingestReplaySpool(): Promise<void> {
  let files: string[];
  try {
    files = (await readdir(SPOOL)).filter((f) => f.endsWith(".flv"));
  } catch {
    return; // not the streaming server
  }
  for (const f of files) {
    const path = join(SPOOL, f);
    try {
      await ingestOne(path, f);
    } catch (err) {
      logger.warn({ err, file: f }, "replay ingest failed; will retry");
    }
  }
}

async function ingestOne(path: string, file: string): Promise<void> {
  const st = await stat(path);
  const streamKey = file.split("__")[0];
  const endedAt = st.mtime;
  const ch = await query<{ id: string }>("SELECT id FROM channels WHERE stream_key = $1", [streamKey]);
  // Haggle TV changes its key every turn: the turn names the show directly.
  const turn = await query<{ channel_id: string; live_shop_id: string | null }>(
    "SELECT channel_id, live_shop_id FROM haggle_tv_sessions WHERE stream_key = $1 ORDER BY created_at DESC LIMIT 1",
    [streamKey]
  ).catch(() => null);
  const turnShop = turn?.rows[0]?.live_shop_id
    ? (
        await query<{ id: string; title: string | null; host_id: string; replay_video_id: string | null }>(
          "SELECT id, title, host_id, replay_video_id FROM live_shops WHERE id = $1",
          [turn.rows[0].live_shop_id]
        )
      ).rows[0]
    : undefined;
  const channelId = ch.rows[0]?.id ?? turn?.rows[0]?.channel_id;

  // The show this recording belongs to: live on this channel while it was recorded.
  const show = turnShop ?? (channelId
    ? (
        await query<{ id: string; title: string | null; host_id: string; replay_video_id: string | null }>(
          `SELECT id, title, host_id, replay_video_id FROM live_shops
            WHERE channel_id = $1 AND status IN ('live','ended')
              AND COALESCE(starts_at, created_at) <= $2
              AND (ended_at IS NULL OR ended_at >= $2::timestamptz - interval '6 hours')
              AND COALESCE(starts_at, created_at) > $2::timestamptz - interval '24 hours'
            ORDER BY COALESCE(starts_at, created_at) DESC LIMIT 1`,
          [channelId, endedAt.toISOString()]
        )
      ).rows[0]
    : undefined);

  if (!show || st.size < MIN_BYTES) {
    await unlink(path).catch(() => undefined);
    return;
  }

  const key = `replays/${show.id}/${file.replace(/[^A-Za-z0-9._-]/g, "_")}`;
  await uploadFile(buckets.uploads, key, path, "video/x-flv");
  const title = `Replay: ${show.title ?? "Live show"}`.slice(0, 255);
  const v = await query<{ id: string }>(
    `INSERT INTO videos (creator_id, channel_id, title, description, type, rating, status, s3_original_key)
     VALUES ($1,$2,$3,$4,'live_recording'::video_type,'PG'::content_rating,'uploading',$5) RETURNING id`,
    [show.host_id, channelId, title, "Replay of a live Haggle TV show.", key]
  );
  await enqueueTranscode({ videoId: v.rows[0].id, s3OriginalKey: key, userId: show.host_id });
  // A show streamed in pieces keeps its first replay; later pieces are still saved as videos.
  await query("UPDATE live_shops SET replay_video_id = COALESCE(replay_video_id, $2) WHERE id = $1", [show.id, v.rows[0].id]);
  await unlink(path).catch(() => undefined);
  logger.info({ show: show.id, video: v.rows[0].id }, "live show replay saved");
}

export function startReplayIngest(): void {
  const tick = () => void ingestReplaySpool();
  setTimeout(tick, 20_000);
  setInterval(tick, 60_000).unref();
}
