/**
 * Adding videos from Google Drive, and releasing held ones.
 *
 *   GET  /api/library/drive-folder?link=   what's in a Drive folder
 *   POST /api/library/drive-import         copy a Drive video into the library
 *   GET  /api/library/videos/:id           where a video is up to
 *   GET  /api/library/waiting              finished or processing, not released
 *   POST /api/library/videos/:id/release   { when: "now" | "hold" | date-time }
 */
import { randomUUID } from "node:crypto";
import { Router, type Router as ExpressRouter } from "express";
import { z } from "zod";
import { query, transaction } from "../config/database";
import { enqueueDriveImport } from "../config/queue";
import { redisClient } from "../config/redis";
import { authenticate } from "../middleware/auth";
import { getChannelAccess, isUuid } from "../middleware/channelAccess";
import { AppError, badRequest, forbidden, notFound } from "../middleware/errorHandler";
import { requireRole } from "../middleware/requireRole";
import { driveFile, driveId, listDriveFolder } from "../services/googleDrive";
import { releaseNow } from "../services/releases";
import { asyncHandler } from "../utils/asyncHandler";
import { ok } from "../utils/response";
import { MAX_VIDEO_BYTES } from "../utils/s3";
import { validateBody } from "../utils/validate";
import type { AuthedRequest } from "../types";

const router: ExpressRouter = Router();
router.use(authenticate, requireRole("creator", "channel_manager", "super_admin"));

const when = z.union([z.enum(["now", "hold"]), z.string().datetime({ offset: true })]);

/** "now" | "hold" | a future time → the columns that say so. */
function releasePlan(w: string): { hold: boolean; at: Date | null } {
  if (w === "now") return { hold: false, at: null };
  if (w === "hold") return { hold: true, at: null };
  const at = new Date(w);
  if (+at <= Date.now()) throw badRequest("That release time has already passed", "BAD_TIME");
  if (+at > Date.now() + 366 * 86_400_000) throw badRequest("Pick a release time within a year", "BAD_TIME");
  return { hold: true, at };
}

router.get(
  "/drive-folder",
  asyncHandler(async (req: AuthedRequest, res) => {
    const found = await listDriveFolder(driveId(String(req.query.link ?? "")).id);
    const { rows } = await query<{ drive_file_id: string; id: string; status: string }>(
      `SELECT drive_file_id, id, status FROM videos
        WHERE drive_file_id = ANY($1) AND status NOT IN ('failed', 'rejected')`,
      [found.videos.map((v) => v.id)]
    );
    const have = new Map(rows.map((r) => [r.drive_file_id, r]));
    ok(res, { ...found, videos: found.videos.map((v) => ({ ...v, importedAs: have.get(v.id)?.id ?? null })) });
  })
);

const importBody = z
  .object({
    link: z.string().trim().min(10).max(500),
    title: z.string().trim().min(1).max(255),
    description: z.string().trim().max(5000).optional(),
    genre: z.string().trim().max(100).optional(),
    tags: z.array(z.string().trim().min(1).max(50)).max(20).optional(),
    type: z.enum(["episode", "movie", "clip", "live_recording"]).default("episode"),
    rating: z.enum(["G", "PG", "PG-13", "TV-14", "TV-MA"]).default("PG"),
    channelId: z.string().uuid().optional(),
    release: when.default("hold"),
  })
  .strict();

router.post(
  "/drive-import",
  validateBody(importBody),
  asyncHandler(async (req: AuthedRequest, res) => {
    const b = req.body as z.infer<typeof importBody>;
    const user = req.user!;
    const { id, folder } = driveId(b.link);
    if (folder) throw badRequest("That link is a folder. Import one video at a time.", "IS_FOLDER");
    if (b.channelId && !(await getChannelAccess(user, b.channelId))) throw forbidden("You don't manage this channel");
    const plan = releasePlan(b.release);
    const file = await driveFile(id);
    if (file.size > MAX_VIDEO_BYTES) throw badRequest("Videos can be up to 10 GB", "TOO_LARGE");

    const key = `${user.id}/${randomUUID()}.mp4`;
    const videoId = await transaction(async (c) => {
      // One import of a file at a time, so asking twice can't make two copies.
      await c.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`drive:${id}`]);
      const dup = await c.query<{ id: string; title: string }>(
        "SELECT id, title FROM videos WHERE drive_file_id = $1 AND status NOT IN ('failed', 'rejected') LIMIT 1",
        [id]
      );
      if (dup.rows[0]) {
        throw new AppError(409, `That file is already in the library as "${dup.rows[0].title}" (${dup.rows[0].id})`, "ALREADY_IMPORTED");
      }
      const { rows } = await c.query<{ id: string }>(
        `INSERT INTO videos (creator_id, channel_id, title, description, type, rating, genre, tags, status,
                             s3_original_key, drive_file_id, hold_release, release_at)
         VALUES ($1,$2,$3,$4,$5::video_type,$6::content_rating,$7,$8,'uploading',$9,$10,$11,$12) RETURNING id`,
        [user.id, b.channelId ?? null, b.title, b.description ?? null, b.type, b.rating, b.genre ?? null, b.tags ?? null, key, id, plan.hold, plan.at]
      );
      return rows[0].id;
    });
    try {
      await enqueueDriveImport({ videoId, driveFileId: id, size: file.size, key, userId: user.id });
    } catch (err) {
      await query("UPDATE videos SET status = 'failed', import_error = 'The import could not be queued' WHERE id = $1", [videoId]);
      throw err;
    }
    ok(res, { videoId, fileName: file.name, sizeMb: Math.round(file.size / 1e6), release: plan.hold ? plan.at?.toISOString() ?? "hold" : "now" }, 201);
  })
);

interface VideoRow {
  id: string; creator_id: string; title: string; status: string; hold_release: boolean; release_at: string | null;
}
async function mine(req: AuthedRequest, id: string): Promise<VideoRow> {
  if (!isUuid(id)) throw notFound("Video not found");
  const { rows } = await query<VideoRow>(
    "SELECT id, creator_id, title, status, hold_release, release_at FROM videos WHERE id = $1",
    [id]
  );
  if (!rows[0]) throw notFound("Video not found");
  if (rows[0].creator_id !== req.user!.id && req.user!.role !== "super_admin") throw forbidden("Not the owner");
  return rows[0];
}

const DETAIL = `v.id, v.title, v.description, v.status, v.duration_seconds, v.is_vertical, v.tags, v.genre, v.rating,
  v.hold_release, v.release_at, v.import_error, v.rejection_reason, v.thumbnail_url, v.published_at,
  v.episode_number, se.number AS season_number, s.id AS show_id, s.title AS show_title, s.status AS show_status`;
const JOINS = "LEFT JOIN shows s ON s.id = v.show_id LEFT JOIN show_seasons se ON se.id = v.season_id";

router.get(
  "/videos/:id",
  asyncHandler(async (req: AuthedRequest, res) => {
    await mine(req, req.params.id);
    const { rows } = await query(`SELECT ${DETAIL} FROM videos v ${JOINS} WHERE v.id = $1`, [req.params.id]);
    const progress = Number((await redisClient.get(`transcode:progress:${req.params.id}`)) ?? 0);
    ok(res, { ...rows[0], processing_percent: rows[0].status === "processing" ? progress : undefined });
  })
);

router.get(
  "/waiting",
  asyncHandler(async (req: AuthedRequest, res) => {
    const { rows } = await query(
      `SELECT ${DETAIL} FROM videos v ${JOINS}
        WHERE v.hold_release AND v.status IN ('uploading', 'processing', 'scheduled') AND ($1 OR v.creator_id = $2)
        ORDER BY v.release_at NULLS LAST, v.created_at LIMIT 200`,
      [req.user!.role === "super_admin", req.user!.id]
    );
    ok(res, { videos: rows });
  })
);

router.post(
  "/videos/:id/release",
  validateBody(z.object({ when }).strict()),
  asyncHandler(async (req: AuthedRequest, res) => {
    const v = await mine(req, req.params.id);
    const plan = releasePlan((req.body as { when: string }).when);
    if (!plan.hold) {
      const out = await releaseNow(v.id);
      if (!out) throw badRequest(v.status === "ready" ? "That video is already out" : "That video isn't waiting for a release", "NOT_HELD");
      return ok(res, { videoId: v.id, title: v.title, live: out.live, note: out.live ? undefined : "It goes out as soon as it finishes processing" });
    }
    // Only something that isn't out yet can be held or given a time.
    const r = await query(
      `UPDATE videos SET hold_release = TRUE, release_at = $2, updated_at = NOW()
        WHERE id = $1 AND status IN ('uploading', 'processing', 'scheduled') AND NOT held_for_review`,
      [v.id, plan.at]
    );
    if (!r.rowCount) throw badRequest(v.status === "ready" ? "That video is already out" : "That video can't be released", "NOT_HELD");
    ok(res, { videoId: v.id, title: v.title, live: false, releaseAt: plan.at?.toISOString() ?? null });
  })
);

export default router;
