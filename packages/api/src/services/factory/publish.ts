/**
 * Publishing an approved micro-episode: it becomes an ordinary `videos` row
 * (type episode, under a show for its series) and goes through the existing
 * upload → transcode pipeline, which makes the HLS ladder, the playout
 * mezzanine and the thumbnail, runs content moderation and marks it ready.
 * From then on On Demand, the Transit TV app and linear playout treat it like
 * any other video.
 *
 * Gates (all server-side): the episode is approved with a completed render, the
 * series is in an active programming collection that has a Transit category
 * (a show without one is invisible in the Transit TV app), the source asset is
 * publishable for edited, ad-supported streaming in the territory
 * (assertPublishable), and the rating does not exceed the collection's.
 */
import { randomUUID } from "crypto";
import { rm } from "fs/promises";
import { join } from "path";
import { query, transaction } from "../../config/database";
import { buckets } from "../../config/storage";
import { enqueuePublish, enqueueTranscode, type FactoryPublishJob } from "../../config/queue";
import { uploadFile } from "../../utils/s3";
import { NotPublishableError, assertPublishable } from "./copyright";
import { factoryStorage, localCopyOf, type StorageDriver } from "./storage";

export const RATINGS = ["G", "PG", "PG-13", "TV-14", "TV-MA"] as const;
export type Rating = (typeof RATINGS)[number];
export const ratingRank = (r: string): number => RATINGS.indexOf(r as Rating);

/** Platform name used for license restrictions on Transit TV distribution. */
export const TRANSIT_PLATFORM = "transit_tv";

import { DestinationError, TRANSIT_CATEGORY_MESSAGE, TRANSIT_CATEGORY_REQUIRED, needsTransitCategory, resolveDestinations, showStateFor, type Destination } from "./distribution";

export class PublishError extends Error {
  constructor(public status: number, public code: string, message: string, public extra?: Record<string, unknown>) {
    super(message);
  }
}

export function showSlug(title: string, id: string): string {
  const base = title.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);
  return `${base || "series"}-${id.slice(0, 8)}`;
}

export const uploadKeyFor = (videoId: string, renderJobId: string): string => `factory/${videoId}/${renderJobId}.mp4`;

interface EpisodeRow {
  id: string; title: string; synopsis: string | null; hook: string | null; episode_number: number; status: string;
  approved_render_id: string | null; series_id: string; series_title: string; logline: string | null;
  asset_id: string; show_id: string | null; collection_id: string | null; collection_name: string | null;
  collection_slug: string | null; collection_status: string | null; max_rating: string | null;
  destinations: string[] | null; series_destinations: string[] | null; transit_category: string | null; collection_channel: string | null;
  render_status: string | null; output_file_id: string | null;
}

export interface PublishResult { videoId: string; showId: string; status: string; created: boolean; destinations: Destination[] }

/**
 * Publish an approved episode. `opts.destinations` says where the series airs
 * (within what its collection allows) and is remembered on the series; left
 * out, the series' earlier choice applies, else the collection's list.
 */
export async function publishEpisode(
  episodeId: string,
  userId: string,
  opts: { territory: string; rating?: Rating; destinations?: string[] },
): Promise<PublishResult> {
  if (!buckets.uploads) throw new PublishError(503, "PUBLISH_UNAVAILABLE", "Video storage is not configured on this server (DO_SPACES_UPLOADS_BUCKET)");

  const result = await transaction(async (c) => {
    const { rows } = await c.query<EpisodeRow>(
      `SELECT e.id, e.title, e.synopsis, e.hook, e.episode_number, e.status, e.approved_render_id,
              s.id AS series_id, s.title AS series_title, s.logline, s.asset_id, s.show_id, s.collection_id,
              s.destinations AS series_destinations, pc.name AS collection_name, pc.slug AS collection_slug, pc.status AS collection_status,
              pc.max_rating::text AS max_rating, pc.destinations, pc.transit_category, pc.channel_id AS collection_channel,
              r.status AS render_status, r.output_file_id
         FROM micro_episodes e
         JOIN micro_series s ON s.id = e.series_id
         LEFT JOIN programming_collections pc ON pc.id = s.collection_id
         LEFT JOIN render_jobs r ON r.id = e.approved_render_id
        WHERE e.id = $1
        FOR UPDATE OF e, s`,
      [episodeId],
    );
    const e = rows[0];
    if (!e) throw new PublishError(404, "NOT_FOUND", "Episode not found");
    if (e.status !== "approved" || !e.approved_render_id) throw new PublishError(422, "EPISODE_NOT_APPROVED", "Only an approved episode can be published");
    if (e.render_status !== "completed" || !e.output_file_id) throw new PublishError(422, "NOT_RENDERED", "The approved render has no finished video");
    if (!e.collection_id) throw new PublishError(422, "NO_COLLECTION", "Put the series in a programming collection first");
    if (e.collection_status !== "active") throw new PublishError(422, "COLLECTION_ARCHIVED", "The series' collection is archived");

    try {
      await assertPublishable(e.asset_id, { territory: opts.territory, platform: TRANSIT_PLATFORM });
    } catch (err) {
      if (err instanceof NotPublishableError) throw new PublishError(422, "RIGHTS_BLOCKED", "The source's rights do not allow publishing", { reasons: err.reasons });
      throw err;
    }

    let destinations: Destination[];
    try {
      destinations = resolveDestinations(opts.destinations ?? e.series_destinations, e.destinations);
    } catch (err) {
      if (err instanceof DestinationError) throw new PublishError(422, err.code, err.message, err.extra);
      throw err;
    }
    // Refuse before anything is written: a show without a category would be
    // published yet never listed by /api/transit.
    if (needsTransitCategory(destinations) && !e.transit_category) {
      throw new PublishError(422, TRANSIT_CATEGORY_REQUIRED, TRANSIT_CATEGORY_MESSAGE, { collectionId: e.collection_id });
    }
    if (opts.destinations || !e.series_destinations) {
      await c.query(`UPDATE micro_series SET destinations = $2, updated_at = NOW() WHERE id = $1`, [e.series_id, destinations]);
    }
    const showState = showStateFor(destinations, e.transit_category);

    const rating = opts.rating ?? (e.max_rating as Rating);
    if (ratingRank(rating) < 0 || ratingRank(rating) > ratingRank(e.max_rating!)) {
      throw new PublishError(422, "RATING_ABOVE_COLLECTION", `${e.collection_name} allows ${e.max_rating} at most`);
    }

    const existing = (await c.query<{ id: string; status: string; s3_original_key: string | null; show_id: string | null }>(
      `SELECT id, status, s3_original_key, show_id FROM videos WHERE factory_episode_id = $1 FOR UPDATE`, [episodeId],
    )).rows[0];
    if (existing) {
      const sameRender = existing.s3_original_key?.endsWith(`/${e.approved_render_id}.mp4`) ?? false;
      if (existing.status === "uploading" || existing.status === "processing") {
        throw new PublishError(409, "PUBLISH_IN_PROGRESS", "This episode is already being published", { videoId: existing.id });
      }
      if (existing.status === "ready" && sameRender) {
        if (e.show_id) await c.query(`UPDATE shows SET status = $2, transit_category = $3, updated_at = NOW() WHERE id = $1`, [e.show_id, showState.status, showState.transit_category]);
        return { videoId: existing.id, showId: existing.show_id ?? e.show_id ?? "", status: existing.status, created: false, job: null, destinations };
      }
      if (existing.status === "ready") {
        throw new PublishError(409, "ALREADY_PUBLISHED", "A different render of this episode is already published", { videoId: existing.id });
      }
    }

    // The series' show: Show → Episodes in the apps. Published (listed) when it
    // goes to the Transit TV app or Influence TV On Demand; its Transit
    // category is set only for the app. Linear-only series keep a draft show.
    const channelId = e.collection_channel ?? (await c.query<{ id: string }>(`SELECT id FROM channels WHERE slug = 'transit-tv'`)).rows[0]?.id;
    if (!channelId) throw new PublishError(422, "NO_CHANNEL", "The collection has no channel and there is no Transit TV channel");
    let showId = e.show_id;
    if (!showId) {
      const show = await c.query<{ id: string }>(
        `INSERT INTO shows (channel_id, title, slug, description, genre, status, transit_category, tags, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
        [channelId, e.series_title.slice(0, 200), showSlug(e.series_title, e.series_id), e.logline?.slice(0, 4000) ?? null,
          e.collection_name, showState.status, showState.transit_category, [e.collection_slug], userId],
      );
      showId = show.rows[0].id;
      await c.query(`UPDATE micro_series SET show_id = $2, updated_at = NOW() WHERE id = $1`, [e.series_id, showId]);
    } else {
      await c.query(`UPDATE shows SET status = $2, transit_category = $3, updated_at = NOW() WHERE id = $1`, [showId, showState.status, showState.transit_category]);
    }

    const description = [e.synopsis, e.logline].filter(Boolean).join("\n\n") || null;
    let videoId: string;
    if (existing) {
      videoId = existing.id;
      await c.query(
        `UPDATE videos SET status = 'uploading', s3_original_key = $2, rating = $3::content_rating, title = $4,
                description = $5, rejection_reason = NULL, show_id = $6, episode_number = $7, updated_at = NOW()
          WHERE id = $1`,
        [videoId, uploadKeyFor(videoId, e.approved_render_id), rating, e.title.slice(0, 500), description, showId, e.episode_number],
      );
    } else {
      videoId = randomUUID();
      await c.query(
        `INSERT INTO videos (id, creator_id, title, description, type, rating, genre, tags, status, s3_original_key,
                             show_id, episode_number, channel_id, factory_episode_id)
         VALUES ($1, $2, $3, $4, 'episode', $5::content_rating, $6, $7, 'uploading', $8, $9, $10, $11, $12)`,
        [videoId, userId, e.title.slice(0, 500), description, rating, e.collection_name, [e.collection_slug],
          uploadKeyFor(videoId, e.approved_render_id), showId, e.episode_number, channelId, episodeId],
      );
    }
    const job: FactoryPublishJob = { videoId, renderJobId: e.approved_render_id, userId };
    return { videoId, showId, status: "uploading", created: true, job, destinations };
  });

  if (result.job) await enqueuePublish(result.job, Date.now());
  return { videoId: result.videoId, showId: result.showId, status: result.status, created: result.created, destinations: result.destinations };
}

/**
 * Worker side: put the render where the transcode pipeline reads uploads, then
 * hand it over. Runs once per (video, render); a video that is no longer
 * waiting for its upload is left alone.
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function runPublishJob(job: FactoryPublishJob): Promise<"queued" | "skipped"> {
  // Ids become file and object names below: accept only UUIDs from the queue.
  if (!UUID_RE.test(job.videoId) || !UUID_RE.test(job.renderJobId)) return "skipped";
  const { rows } = await query<{ status: string; s3_original_key: string; storage_driver: StorageDriver; storage_key: string }>(
    `SELECT v.status, v.s3_original_key, f.storage_driver, f.storage_key
       FROM videos v
       JOIN render_jobs r ON r.id = $2
       JOIN media_files f ON f.id = r.output_file_id
      WHERE v.id = $1`,
    [job.videoId, job.renderJobId],
  );
  const row = rows[0];
  if (!row || row.status !== "uploading" || row.s3_original_key !== uploadKeyFor(job.videoId, job.renderJobId)) return "skipped";
  if (!buckets.uploads) throw new Error("DO_SPACES_UPLOADS_BUCKET is not set");

  const work = join(factoryStorage.workDir, `publish-${job.videoId}.mp4`);
  const path = await localCopyOf(row.storage_driver, row.storage_key, work);
  try {
    await uploadFile(buckets.uploads, row.s3_original_key, path, "video/mp4");
  } finally {
    if (path === work) await rm(work, { force: true });
  }
  await enqueueTranscode({ videoId: job.videoId, s3OriginalKey: row.s3_original_key, userId: job.userId });
  return "queued";
}

/** After the last failed attempt: the video stops waiting so it can be published again. */
export async function failPublish(videoId: string, reason: string): Promise<void> {
  await query(
    `UPDATE videos SET status = 'failed', rejection_reason = $2 WHERE id = $1 AND status = 'uploading'`,
    [videoId, reason.slice(0, 500)],
  );
}
