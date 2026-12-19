/**
 * Players check in here every ~30 seconds while something plays. One session
 * per playback; each check-in adds the seconds watched since the last one.
 */
import { Router, type Router as ExpressRouter } from "express";
import { z } from "zod";
import { query } from "../config/database";
import { optionalAuth } from "../middleware/auth";
import { asyncHandler } from "../utils/asyncHandler";
import { validateBody } from "../utils/validate";
import type { AuthedRequest } from "../types";

const router: ExpressRouter = Router();

const beat = z.object({
  sessionId: z.string().uuid(),
  anonId: z.string().max(64).optional(),
  app: z.enum(["influence", "transit"]).default("influence"),
  platform: z.enum(["web", "ios", "android", "firetv", "googletv", "roku"]).default("web"),
  kind: z.enum(["vod", "live"]),
  videoId: z.string().uuid().optional().nullable(),
  channelId: z.string().uuid().optional().nullable(),
  // Seconds actually watched since the last check-in.
  seconds: z.number().int().min(0).max(600),
  position: z.number().min(0).max(86400).optional(),
  duration: z.number().min(0).max(86400).optional(),
});

// POST /api/watch/beat
router.post(
  "/beat",
  optionalAuth,
  validateBody(beat),
  asyncHandler(async (req: AuthedRequest, res) => {
    const b = req.body as z.infer<typeof beat>;
    // Count at most 2 minutes per check-in and 8 hours per session.
    const add = Math.min(b.seconds, 120);
    await query(
      `INSERT INTO watch_sessions
         (id, user_id, anon_id, app, platform, kind, video_id, channel_id, show_id, seconds, max_position, duration_seconds)
       VALUES ($1, $2, $3, $4, $5, $6,
               (SELECT id FROM videos WHERE id = $7),
               (SELECT id FROM channels WHERE id = COALESCE($8, (SELECT channel_id FROM videos WHERE id = $7))),
               (SELECT show_id FROM videos WHERE id = $7),
               $9, $10, $11)
       ON CONFLICT (id) DO UPDATE SET
         seconds = LEAST(watch_sessions.seconds + $9, 28800),
         last_seen_at = NOW(),
         user_id = COALESCE(watch_sessions.user_id, EXCLUDED.user_id),
         max_position = GREATEST(COALESCE(watch_sessions.max_position, 0), COALESCE(EXCLUDED.max_position, 0)),
         duration_seconds = COALESCE(EXCLUDED.duration_seconds, watch_sessions.duration_seconds)`,
      [
        b.sessionId, req.user?.id ?? null, b.anonId ?? null, b.app, b.platform, b.kind,
        b.videoId ?? null, b.channelId ?? null, add,
        b.position != null ? Math.round(b.position) : null, b.duration ? Math.round(b.duration) : null,
      ]
    );
    res.status(204).end();
  })
);

export default router;
