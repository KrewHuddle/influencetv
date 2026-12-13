import { Router, type Router as ExpressRouter } from "express";
import { z } from "zod";
import { query } from "../config/database";
import { authenticate, clearUserCache } from "../middleware/auth";
import { requireRole } from "../middleware/requireRole";
import { badRequest, forbidden, notFound } from "../middleware/errorHandler";
import { asyncHandler } from "../utils/asyncHandler";
import { ok } from "../utils/response";
import { validateBody } from "../utils/validate";
import { sendEmail } from "../config/email";
import { env } from "../config/env";
import { parseYouTubeLink, YouTubeLinkError } from "../services/youtubeLinks";
import { resolveForImport } from "../services/youtube";
import type { AuthedRequest } from "../types";
import { CARRIAGE_VERSION, readSignature, recordAcceptance } from "../services/agreements";

/**
 * Content submissions: anyone with an account sends in a film, show or series
 * (uploaded files and/or YouTube links). Nothing is public until the network
 * approves it; the submitter keeps 40% of the ad money their content earns.
 */
const router: ExpressRouter = Router();

export const SUBMISSION_AGREEMENT_VERSION = CARRIAGE_VERSION;
const HOLD_REASON = "needs review: submitted content";
const MAX_ITEMS = 25;

router.use(authenticate);

async function account(userId: string) {
  const { rows } = await query<{ email: string; email_verified: boolean; is_active: boolean; role: string; display_name: string | null }>(
    "SELECT email, email_verified, is_active, role, display_name FROM users WHERE id = $1",
    [userId]
  );
  const u = rows[0];
  if (!u?.is_active) throw forbidden("This account can't submit content");
  if (!u.email_verified) throw badRequest("Confirm your email address first, then send in your content", "EMAIL_NOT_VERIFIED");
  return u;
}

// POST /api/submissions/prepare — lets a viewer account upload files.
router.post(
  "/prepare",
  asyncHandler(async (req: AuthedRequest, res) => {
    const u = await account(req.user!.id);
    if (u.role === "viewer") {
      await query("UPDATE users SET role = 'creator', updated_at = NOW() WHERE id = $1 AND role = 'viewer'", [req.user!.id]);
      await clearUserCache(req.user!.id);
    }
    ok(res, { ready: true, agreementVersion: SUBMISSION_AGREEMENT_VERSION });
  })
);

const submitSchema = z.object({
  kind: z.enum(["film", "series", "show", "short", "other"]),
  title: z.string().trim().min(2).max(200),
  description: z.string().trim().max(5000).optional(),
  credit: z.string().trim().max(200).optional(),
  videoIds: z.array(z.string().uuid()).max(MAX_ITEMS).default([]),
  youtubeLinks: z.array(z.string().trim().min(5).max(300)).max(MAX_ITEMS).default([]),
  agreementVersion: z.string(),
  agree: z.literal(true),
  signerName: z.string().trim().min(2).max(150),
  organization: z.string().trim().max(200).optional(),
}).strict();

// POST /api/submissions — send it in for review.
router.post(
  "/",
  validateBody(submitSchema),
  asyncHandler(async (req: AuthedRequest, res) => {
    const b = req.body as z.infer<typeof submitSchema>;
    const u = await account(req.user!.id);
    const sig = readSignature({ version: b.agreementVersion, signerName: b.signerName, organization: b.organization });
    const youtubeIds: string[] = [];
    for (const link of b.youtubeLinks) {
      try {
        const p = parseYouTubeLink(link);
        if (p.kind !== "video") throw new YouTubeLinkError("Paste links to single videos, one per line (not a playlist or channel)");
        if (!youtubeIds.includes(p.videoId)) youtubeIds.push(p.videoId);
      } catch (e) {
        throw badRequest(e instanceof YouTubeLinkError ? `${e.message}: ${link}` : `That doesn't look like a YouTube link: ${link}`, "BAD_LINK");
      }
    }
    const videoIds = [...new Set(b.videoIds)];
    if (videoIds.length + youtubeIds.length === 0) throw badRequest("Add at least one video file or YouTube link", "NO_CONTENT");
    if (videoIds.length) {
      const own = await query<{ id: string }>(
        "SELECT id FROM videos WHERE id = ANY($1::uuid[]) AND creator_id = $2",
        [videoIds, req.user!.id]
      );
      if (own.rowCount !== videoIds.length) throw forbidden("Those aren't your uploads");
      // Keep them off the air until the network approves the submission.
      await query(
        `UPDATE videos SET held_for_review = TRUE,
           status = CASE WHEN status = 'ready' THEN 'rejected'::video_status ELSE status END,
           rejection_reason = CASE WHEN status = 'ready' THEN $2 ELSE rejection_reason END,
           updated_at = NOW()
         WHERE id = ANY($1::uuid[])`,
        [videoIds, HOLD_REASON]
      );
    }
    const { rows } = await query<{ id: string }>(
      `INSERT INTO content_submissions
         (user_id, kind, title, description, credit, video_ids, youtube_ids, agreement_version, signer_name)
       VALUES ($1,$2,$3,$4,$5,$6::uuid[],$7,$8,$9) RETURNING id`,
      [req.user!.id, b.kind, b.title, b.description || null, b.credit || null, videoIds, youtubeIds, SUBMISSION_AGREEMENT_VERSION, sig.signerName]
    );
    await recordAcceptance(req, req.user!.id, sig, { submissionId: rows[0].id });

    const items = videoIds.length + youtubeIds.length;
    await sendEmail(
      u.email,
      "We got your submission",
      `<p>Thanks for sending “${esc(b.title)}” to Influence TV (${items} video${items === 1 ? "" : "s"}).</p>
       <p>Our team reviews every submission, usually within a few days. We'll email you when it's approved, and you can check on it any time at <a href="${env.FRONTEND_URL}/submit">${env.FRONTEND_URL}/submit</a>.</p>`,
      `Thanks for sending "${b.title}" to Influence TV. We'll email you when it's reviewed.`
    ).catch(() => undefined);
    const admins = await query<{ email: string }>("SELECT email FROM users WHERE role = 'super_admin' AND email IS NOT NULL");
    for (const a of admins.rows) {
      await sendEmail(
        a.email,
        `New content submission: ${b.title}`,
        `<p>${esc(u.display_name ?? u.email)} sent in “${esc(b.title)}” (${b.kind}, ${items} video${items === 1 ? "" : "s"}).</p>
         <p><a href="${env.FRONTEND_URL}/admin/submissions">Review it</a></p>`,
        `New submission: ${b.title}. Review at ${env.FRONTEND_URL}/admin/submissions`
      ).catch(() => undefined);
    }
    ok(res, { id: rows[0].id, status: "pending" }, 201);
  })
);

// GET /api/submissions/mine
router.get(
  "/mine",
  asyncHandler(async (req: AuthedRequest, res) => {
    const { rows } = await query(
      `SELECT id, kind, title, status, review_note, created_at, reviewed_at,
              cardinality(video_ids) + cardinality(youtube_ids) AS items
         FROM content_submissions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50`,
      [req.user!.id]
    );
    ok(res, { submissions: rows });
  })
);

// ─────────── Admin review ───────────
const admin = requireRole("moderator");

// GET /api/submissions/admin?status=pending
router.get(
  "/admin",
  admin,
  asyncHandler(async (req, res) => {
    const status = ["pending", "approved", "declined"].includes(req.query.status as string)
      ? (req.query.status as string)
      : "pending";
    const { rows } = await query(
      `SELECT s.id, s.kind, s.title, s.description, s.credit, s.status, s.review_note, s.created_at,
              s.youtube_ids, s.revenue_share_percent, s.signer_name, s.agreement_version,
              u.email, u.display_name,
              COALESCE((SELECT json_agg(json_build_object(
                  'id', v.id, 'title', v.title, 'status', v.status, 'duration', v.duration_seconds,
                  'thumbnail', v.thumbnail_url, 'playable', v.hls_url IS NOT NULL))
                FROM videos v WHERE v.id = ANY(s.video_ids)), '[]') AS videos
         FROM content_submissions s JOIN users u ON u.id = s.user_id
        WHERE s.status = $1 ORDER BY s.created_at ${status === "pending" ? "ASC" : "DESC"} LIMIT 100`,
      [status]
    );
    ok(res, { submissions: rows });
  })
);

// POST /api/submissions/admin/:id/decide  { decision: "approve" | "decline", note? }
router.post(
  "/admin/:id/decide",
  admin,
  validateBody(z.object({ decision: z.enum(["approve", "decline"]), note: z.string().trim().max(2000).optional() }).strict()),
  asyncHandler(async (req: AuthedRequest, res) => {
    const { decision, note } = req.body as { decision: "approve" | "decline"; note?: string };
    const { rows } = await query<{
      id: string; user_id: string; title: string; status: string; video_ids: string[]; youtube_ids: string[];
    }>("SELECT id, user_id, title, status, video_ids, youtube_ids FROM content_submissions WHERE id = $1", [req.params.id]);
    const s = rows[0];
    if (!s) throw notFound("Submission not found");
    if (s.status !== "pending") throw badRequest("This submission has already been reviewed", "ALREADY_REVIEWED");

    let added = 0;
    if (decision === "approve") {
      // Files: release them. Ones still processing go live when they finish.
      if (s.video_ids.length) {
        const r = await query(
          `UPDATE videos SET held_for_review = FALSE,
             status = CASE WHEN status = 'rejected' AND hls_url IS NOT NULL THEN 'ready'::video_status ELSE status END,
             rejection_reason = CASE WHEN status = 'rejected' AND hls_url IS NOT NULL THEN NULL ELSE rejection_reason END,
             published_at = COALESCE(published_at, NOW()), updated_at = NOW()
           WHERE id = ANY($1::uuid[])`,
          [s.video_ids]
        );
        added += r.rowCount ?? 0;
      }
      // YouTube links: added as on-demand titles in the submitter's library.
      if (s.youtube_ids.length) {
        const found = await resolveForImport(s.youtube_ids);
        for (const v of found) {
          if (!v.embeddable) continue;
          const r = await query(
            `INSERT INTO videos
               (creator_id, title, type, status, duration_seconds, thumbnail_url,
                youtube_video_id, youtube_channel_title, is_vertical, published_at)
             SELECT $1,$2,'youtube_embed','ready',$3,$4,$5,$6,$7,NOW()
              WHERE NOT EXISTS (SELECT 1 FROM videos WHERE creator_id = $1 AND youtube_video_id = $5)`,
            [s.user_id, v.title.slice(0, 500), v.durationSeconds ?? null, v.thumbnailUrl,
             v.youtubeVideoId, v.channelTitle?.slice(0, 255) ?? null, v.vertical]
          );
          added += r.rowCount ?? 0;
        }
      }
    } else if (s.video_ids.length) {
      await query(
        `UPDATE videos SET status = 'rejected', rejection_reason = 'submission declined', updated_at = NOW()
         WHERE id = ANY($1::uuid[])`,
        [s.video_ids]
      );
    }

    await query(
      `UPDATE content_submissions SET status = $2, review_note = $3, reviewed_by = $4, reviewed_at = NOW() WHERE id = $1`,
      [s.id, decision === "approve" ? "approved" : "declined", note || null, req.user!.id]
    );
    const who = await query<{ email: string }>("SELECT email FROM users WHERE id = $1", [s.user_id]);
    if (who.rows[0]) {
      const approved = decision === "approve";
      await sendEmail(
        who.rows[0].email,
        approved ? `“${s.title}” is on Influence TV` : `About your submission “${s.title}”`,
        approved
          ? `<p>Good news: “${esc(s.title)}” was approved and is now on Influence TV.</p>${note ? `<p>${esc(note)}</p>` : ""}`
          : `<p>Thanks for sending “${esc(s.title)}”. We aren't able to add it right now.</p>${note ? `<p>${esc(note)}</p>` : ""}`,
        approved ? `"${s.title}" was approved and is now on Influence TV.` : `We aren't able to add "${s.title}" right now.${note ? ` ${note}` : ""}`
      ).catch(() => undefined);
    }
    ok(res, { status: decision === "approve" ? "approved" : "declined", added });
  })
);

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

export default router;
