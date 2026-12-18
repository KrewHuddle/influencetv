import crypto from "crypto";
import { Router, type Router as ExpressRouter, type NextFunction, type Response } from "express";
import multer from "multer";
import multerS3 from "multer-s3";
import { spacesClient, buckets } from "../config/storage";
import { z } from "zod";
import { query, transaction } from "../config/database";
import { validateBody } from "../utils/validate";
import { fileEpisode } from "../services/episodeFiling";
import { redisClient } from "../config/redis";
import { enqueueTranscode } from "../config/queue";
import { authenticate, authenticateOrKey } from "../middleware/auth";
import { requireRole } from "../middleware/requireRole";
import { asyncHandler } from "../utils/asyncHandler";
import { ok } from "../utils/response";
import { badRequest, forbidden, notFound } from "../middleware/errorHandler";
import {
  createMultipartUpload,
  completeMultipartUpload,
  startSizedMultipart,
  abortMultipartUpload,
  MAX_VIDEO_BYTES,
} from "../utils/s3";
import type { AuthedRequest } from "../types";

const VIDEO_MIME = [
  "video/mp4",
  "video/quicktime",
  "video/x-msvideo",
  "video/x-matroska",
];
const MAX_BYTES = MAX_VIDEO_BYTES; // 10 GB

const uploadDirect = multer({
  storage: multerS3({
    s3: spacesClient,
    bucket: buckets.uploads,
    contentType: multerS3.AUTO_CONTENT_TYPE,
    key: (req, _file, cb) => {
      const userId = (req as AuthedRequest).user!.id;
      cb(null, `${userId}/${crypto.randomUUID()}.mp4`);
    },
  }),
  limits: { fileSize: MAX_BYTES },
  fileFilter: (_req, file, cb) => cb(null, VIDEO_MIME.includes(file.mimetype)),
});

const router: ExpressRouter = Router();

/**
 * Only a YouTube title can be swapped for a file, by someone who can run its
 * channel (any member), whoever added it, or a super admin.
 */
async function assertCanReplace(videoId: string, userId: string, role: string): Promise<void> {
  if (!/^[0-9a-f-]{36}$/i.test(videoId)) throw badRequest("Unknown video", "BAD_VIDEO");
  const { rows } = await query<{ youtube_video_id: string | null; has_file: boolean; creator_id: string; member: boolean }>(
    `SELECT v.youtube_video_id, v.s3_mezzanine_key IS NOT NULL AS has_file, v.creator_id,
            EXISTS (SELECT 1 FROM channel_members m WHERE m.channel_id = v.channel_id AND m.user_id = $2) AS member
       FROM videos v WHERE v.id = $1`,
    [videoId, userId]
  );
  const v = rows[0];
  if (!v) throw notFound("Video not found");
  if (!v.youtube_video_id) throw badRequest("That video already plays from a file", "NOT_YOUTUBE");
  if (v.has_file) throw badRequest("That video already has its original file", "HAS_FILE");
  if (role !== "super_admin" && v.creator_id !== userId && !v.member) throw forbidden("Not your channel's video");
}
const staffRoles = requireRole("creator", "channel_manager", "super_admin");
/**
 * Creators upload shows; a self-serve advertiser (a viewer with an advertiser
 * account) may upload their commercial too. Theirs stays private (held) and
 * can't replace anything.
 */
const creatorRoles = (req: AuthedRequest, res: Response, next: NextFunction): void => {
  staffRoles(req, res, async (err?: unknown) => {
    if (!err) return next();
    try {
      const adv = req.user
        ? await query("SELECT 1 FROM advertisers WHERE user_id = $1", [req.user.id])
        : null;
      if (!adv?.rowCount) return next(err);
      if (req.body && typeof req.body === "object") {
        delete (req.body as Record<string, unknown>).replaceVideoId;
        (req.body as Record<string, unknown>).hold = "true";
        (req.body as Record<string, unknown>).type = "clip";
      }
      (req as AuthedRequest & { advertiserUpload?: boolean }).advertiserUpload = true;
      next();
    } catch (e) {
      next(e);
    }
  });
};

/**
 * A video file is now in the uploads bucket at `key`: either swap it in for a
 * YouTube title, or create the video, then queue the transcode.
 */
async function registerUpload(
  key: string,
  originalName: string,
  fields: Record<string, string>,
  user: { id: string; role: string }
): Promise<{ videoId: string; status: string }> {
  // Replacing a YouTube title with its original file: same video, new source.
  const replaceId = fields.replaceVideoId;
  if (replaceId) {
    await assertCanReplace(replaceId, user.id, user.role);
    await query(
      `UPDATE videos SET s3_original_key = $2, replacing_since = NOW(), replace_error = NULL, updated_at = NOW()
       WHERE id = $1`,
      [replaceId, key]
    );
    await enqueueTranscode({ videoId: replaceId, s3OriginalKey: key, userId: user.id, replace: true });
    return { videoId: replaceId, status: "replacing" };
  }

  // Optional metadata (bulk uploader sends the full set).
  const VIDEO_TYPES = ["episode", "movie", "clip", "live_recording"];
  const RATINGS = ["G", "PG", "PG-13", "TV-14", "TV-MA"];
  const b = fields;
  const type = VIDEO_TYPES.includes(b.type) ? b.type : "episode";
  const rating = RATINGS.includes(b.rating) ? b.rating : "PG";
  const description = b.description?.slice(0, 5000) || null;
  const genre = b.genre?.slice(0, 100) || null;
  const tags = b.tags
    ? b.tags
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 20)
    : null;
  const isPremium = b.isPremium === "true";

  const { rows } = await query<{ id: string }>(
    `INSERT INTO videos
       (creator_id, title, description, type, rating, genre, tags, is_premium,
        status, s3_original_key, held_for_review)
     VALUES ($1,$2,$3,$4::video_type,$5::content_rating,$6,$7,$8,'uploading',$9,$10)
     RETURNING id`,
    [
      user.id,
      (b.title as string) || originalName,
      description,
      type,
      rating,
      genre,
      tags,
      isPremium,
      key,
      // Sent in through "Submit your content": private until approved.
      b.hold === "true",
    ]
  );
  const videoId = rows[0].id;
  await enqueueTranscode({
    videoId,
    s3OriginalKey: key,
    userId: user.id,
  });
  return { videoId, status: "uploading" };
}

// ─────────── POST /video (direct upload, ≤ multipart threshold) ───────────
router.post(
  "/video",
  authenticate,
  creatorRoles,
  uploadDirect.single("video"),
  asyncHandler(async (req: AuthedRequest, res) => {
    const file = req.file as (Express.Multer.File & { key: string }) | undefined;
    if (!file) throw badRequest("No video file (mp4/mov/avi/mkv, up to 10 GB)");

    const fields = { ...((req.body ?? {}) as Record<string, string>) };
    if ((req as AuthedRequest & { advertiserUpload?: boolean }).advertiserUpload) {
      delete fields.replaceVideoId;
      Object.assign(fields, { hold: "true", type: "clip" });
    }
    const out = await registerUpload(file.key, file.originalname, fields, req.user!);
    ok(res, out, 201);
  })
);

// ─────────── Browser → Spaces multipart (big files, up to 10 GB) ───────────
// 1. POST /multipart/start  → part URLs; the browser PUTs each part to Spaces.
// 2. POST /multipart/complete → joins the parts and registers the video.
// 3. POST /multipart/abort   → drops an unfinished upload.
const ownsKey = (key: unknown, userId: string): key is string =>
  typeof key === "string" && key.startsWith(`${userId}/`) && /^[0-9a-f-]+\/[0-9a-f-]{36}\.mp4$/i.test(key);

router.post(
  "/multipart/start",
  authenticateOrKey,
  creatorRoles,
  asyncHandler(async (req: AuthedRequest, res) => {
    const { contentType, size } = (req.body ?? {}) as { contentType?: string; size?: number };
    if (!contentType || !VIDEO_MIME.includes(contentType)) throw badRequest("Unsupported video type (mp4, mov, avi, mkv)");
    if (typeof size !== "number" || !Number.isFinite(size) || size <= 0) throw badRequest("File size required");
    if (size > MAX_BYTES) throw badRequest("Videos can be up to 10 GB", "TOO_LARGE");
    if (req.body?.replaceVideoId) await assertCanReplace(String(req.body.replaceVideoId), req.user!.id, req.user!.role);
    const key = `${req.user!.id}/${crypto.randomUUID()}.mp4`;
    const { uploadId, partSize, parts } = await startSizedMultipart(buckets.uploads, key, contentType, size);
    ok(res, { key, uploadId, partSize, parts });
  })
);

router.post(
  "/multipart/complete",
  authenticateOrKey,
  creatorRoles,
  asyncHandler(async (req: AuthedRequest, res) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const parts = b.parts as Array<{ ETag: string; PartNumber: number }> | undefined;
    if (!ownsKey(b.key, req.user!.id)) throw forbidden("Not your upload");
    if (typeof b.uploadId !== "string" || !Array.isArray(parts) || !parts.length) {
      throw badRequest("uploadId and parts required");
    }
    await completeMultipartUpload(buckets.uploads, b.key, b.uploadId, parts);
    const fields: Record<string, string> = {};
    for (const k of ["replaceVideoId", "title", "description", "genre", "tags", "type", "rating", "isPremium", "hold"]) {
      if (typeof b[k] === "string") fields[k] = b[k] as string;
    }
    const out = await registerUpload(b.key, typeof b.filename === "string" ? b.filename : "video.mp4", fields, req.user!);
    ok(res, out, 201);
  })
);

router.post(
  "/multipart/abort",
  authenticateOrKey,
  creatorRoles,
  asyncHandler(async (req: AuthedRequest, res) => {
    const { key, uploadId } = (req.body ?? {}) as { key?: unknown; uploadId?: unknown };
    if (!ownsKey(key, req.user!.id) || typeof uploadId !== "string") throw badRequest("Unknown upload");
    await abortMultipartUpload(buckets.uploads, key, uploadId).catch(() => undefined);
    ok(res, { aborted: true });
  })
);

// ─────────── POST /file-episode (put an upload in a Transit TV show) ───────────
// For the production studio that uploads with an access key: files the video
// as season S episode N of the show it names by its own stable key, making the
// show (published, in the Transit TV channel) the first time. Episodes then
// play in order in the app, each one leading to the next.
const fileEpisodeBody = z.object({
  videoId: z.string().uuid(),
  showKey: z.string().trim().min(1).max(100),
  showTitle: z.string().trim().min(1).max(200),
  showDescription: z.string().trim().max(4000).nullable().optional(),
  category: z.enum(["drama", "motivation", "business", "cooking", "faith"]).default("drama"),
  seasonNumber: z.number().int().min(1).max(999).default(1),
  episodeNumber: z.number().int().min(1).max(9999),
  freeEpisodes: z.number().int().min(0).max(9999).nullable().optional(),
}).strict();

router.post(
  "/file-episode",
  authenticateOrKey,
  staffRoles,
  validateBody(fileEpisodeBody),
  asyncHandler(async (req: AuthedRequest, res) => {
    const filed = await transaction((c) => fileEpisode(c, req.user!, req.body as z.infer<typeof fileEpisodeBody>));
    ok(res, filed, filed.createdShow ? 201 : 200);
  })
);

// ─────────── GET /presign (multipart, files >100MB) ───────────
router.get(
  "/presign",
  authenticate,
  staffRoles,
  asyncHandler(async (req: AuthedRequest, res) => {
    const filename = (req.query.filename as string) ?? "video.mp4";
    const contentType = (req.query.contentType as string) ?? "video/mp4";
    if (!VIDEO_MIME.includes(contentType)) throw badRequest("Unsupported type");

    const key = `${req.user!.id}/${crypto.randomUUID()}.mp4`;
    const { rows } = await query<{ id: string }>(
      `INSERT INTO videos (creator_id, title, status, s3_original_key)
       VALUES ($1,$2,'uploading',$3) RETURNING id`,
      [req.user!.id, filename, key]
    );
    const { uploadId, parts } = await createMultipartUpload(
      buckets.uploads,
      key,
      contentType
    );
    ok(res, { videoId: rows[0].id, key, uploadId, parts });
  })
);

// ─────────── POST /complete (finish multipart + queue) ───────────
router.post(
  "/complete",
  authenticate,
  staffRoles,
  asyncHandler(async (req: AuthedRequest, res) => {
    const { videoId, uploadId, parts } = req.body as {
      videoId: string;
      uploadId: string;
      parts: Array<{ ETag: string; PartNumber: number }>;
    };
    if (!videoId || !uploadId || !Array.isArray(parts)) {
      throw badRequest("videoId, uploadId, parts required");
    }

    const { rows } = await query<{ s3_original_key: string; creator_id: string }>(
      "SELECT s3_original_key, creator_id FROM videos WHERE id = $1",
      [videoId]
    );
    const video = rows[0];
    if (!video) throw notFound("Video not found");
    if (video.creator_id !== req.user!.id && req.user!.role !== "super_admin") {
      throw forbidden("Not the owner");
    }

    await completeMultipartUpload(
      buckets.uploads,
      video.s3_original_key,
      uploadId,
      parts
    );
    await enqueueTranscode({
      videoId,
      s3OriginalKey: video.s3_original_key,
      userId: req.user!.id,
    });
    ok(res, { videoId, status: "uploading" });
  })
);

// ─────────── GET /mine — titles and sizes of my uploads (skip re-uploads) ───────────
router.get(
  "/mine",
  authenticateOrKey,
  creatorRoles,
  asyncHandler(async (req: AuthedRequest, res) => {
    const { rows } = await query<{ id: string; title: string | null; status: string; duration_seconds: number | null }>(
      `SELECT id, title, status, duration_seconds FROM videos
       WHERE creator_id = $1 ORDER BY created_at DESC LIMIT 5000`,
      [req.user!.id]
    );
    ok(res, { videos: rows });
  })
);

// ─────────── GET /status/:videoId (owner or admin) ───────────
router.get(
  "/status/:videoId",
  authenticateOrKey,
  asyncHandler(async (req: AuthedRequest, res) => {
    const { rows } = await query<{
      status: string;
      creator_id: string;
      hls_url: string | null;
    }>("SELECT status, creator_id, hls_url FROM videos WHERE id = $1", [
      req.params.videoId,
    ]);
    const video = rows[0];
    if (!video) throw notFound("Video not found");
    if (video.creator_id !== req.user!.id && req.user!.role !== "super_admin") {
      throw forbidden("Not the owner");
    }
    const progress = Number(
      (await redisClient.get(`transcode:progress:${req.params.videoId}`)) ?? 0
    );
    ok(res, { status: video.status, progress, hlsUrl: video.hls_url });
  })
);

export default router;
