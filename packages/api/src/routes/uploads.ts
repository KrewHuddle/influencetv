import crypto from "crypto";
import { Router, type Router as ExpressRouter } from "express";
import multer from "multer";
import multerS3 from "multer-s3";
import { spacesClient, buckets } from "../config/storage";
import { query } from "../config/database";
import { redisClient } from "../config/redis";
import { enqueueTranscode } from "../config/queue";
import { authenticate } from "../middleware/auth";
import { requireRole } from "../middleware/requireRole";
import { asyncHandler } from "../utils/asyncHandler";
import { ok } from "../utils/response";
import { badRequest, forbidden, notFound } from "../middleware/errorHandler";
import {
  createMultipartUpload,
  completeMultipartUpload,
} from "../utils/s3";
import type { AuthedRequest } from "../types";

const VIDEO_MIME = [
  "video/mp4",
  "video/quicktime",
  "video/x-msvideo",
  "video/x-matroska",
];
const MAX_BYTES = 50 * 1024 * 1024 * 1024; // 50GB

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
  const { rows } = await query<{ youtube_video_id: string | null; creator_id: string; member: boolean }>(
    `SELECT v.youtube_video_id, v.creator_id,
            EXISTS (SELECT 1 FROM channel_members m WHERE m.channel_id = v.channel_id AND m.user_id = $2) AS member
       FROM videos v WHERE v.id = $1`,
    [videoId, userId]
  );
  const v = rows[0];
  if (!v) throw notFound("Video not found");
  if (!v.youtube_video_id) throw badRequest("That video already plays from a file", "NOT_YOUTUBE");
  if (role !== "super_admin" && v.creator_id !== userId && !v.member) throw forbidden("Not your channel's video");
}
const creatorRoles = requireRole("creator", "channel_manager", "super_admin");

// ─────────── POST /video (direct upload, ≤ multipart threshold) ───────────
router.post(
  "/video",
  authenticate,
  creatorRoles,
  uploadDirect.single("video"),
  asyncHandler(async (req: AuthedRequest, res) => {
    const file = req.file as (Express.Multer.File & { key: string }) | undefined;
    if (!file) throw badRequest("No video file (mp4/mov/avi/mkv, ≤50GB)");

    // Replacing a YouTube title with its original file: same video, new source.
    const replaceId = (req.body as Record<string, string> | undefined)?.replaceVideoId;
    if (replaceId) {
      await assertCanReplace(replaceId, req.user!.id, req.user!.role);
      await query(
        `UPDATE videos SET s3_original_key = $2, replacing_since = NOW(), replace_error = NULL, updated_at = NOW()
         WHERE id = $1`,
        [replaceId, file.key]
      );
      await enqueueTranscode({ videoId: replaceId, s3OriginalKey: file.key, userId: req.user!.id, replace: true });
      ok(res, { videoId: replaceId, status: "replacing" }, 201);
      return;
    }

    // Optional metadata (bulk uploader sends the full set).
    const VIDEO_TYPES = ["episode", "movie", "clip", "live_recording"];
    const RATINGS = ["G", "PG", "PG-13", "TV-14", "TV-MA"];
    const b = (req.body ?? {}) as Record<string, string>;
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
          status, s3_original_key)
       VALUES ($1,$2,$3,$4::video_type,$5::content_rating,$6,$7,$8,'uploading',$9)
       RETURNING id`,
      [
        req.user!.id,
        (b.title as string) || file.originalname,
        description,
        type,
        rating,
        genre,
        tags,
        isPremium,
        file.key,
      ]
    );
    const videoId = rows[0].id;
    await enqueueTranscode({
      videoId,
      s3OriginalKey: file.key,
      userId: req.user!.id,
    });
    ok(res, { videoId, status: "uploading" }, 201);
  })
);

// ─────────── GET /presign (multipart, files >100MB) ───────────
router.get(
  "/presign",
  authenticate,
  creatorRoles,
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
  creatorRoles,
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

// ─────────── GET /status/:videoId (owner or admin) ───────────
router.get(
  "/status/:videoId",
  authenticate,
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
