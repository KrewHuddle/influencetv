import { CARRIAGE_VERSION as AGREEMENT_VERSION } from "./agreements";
import { query, transaction } from "../config/database";
import { env } from "../config/env";
import { badRequest } from "../middleware/errorHandler";
import { channelSubmittedAdminEmail, sendEmail } from "../config/email";
import { addOrInviteToChannel, afterTeamChange, type TeamChange } from "./channelTeam";

/** Channels sign the Non-Exclusive Carriage Agreement + Content Standards. */
export { CARRIAGE_VERSION as AGREEMENT_VERSION } from "./agreements";

export const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 100);

/**
 * Create a channel and hand it to its owner. An owner with no account yet is
 * emailed an invite and becomes the owner once they sign up and verify.
 * `reviewStatus` 'draft' keeps it hidden until its team finishes setup and the
 * network approves it; channels the network makes itself start 'approved'.
 */
export async function createChannelWithOwner(opts: {
  name: string;
  slug?: string;
  genre?: string | null;
  description?: string | null;
  requiresPremium?: boolean;
  ownerEmail: string;
  actorId: string;
  reviewStatus: "draft" | "approved";
  /** 'self_serve': the owner started it themselves from the Partners page. */
  createdVia?: "admin" | "self_serve";
}): Promise<{ id: string; slug: string; change: TeamChange }> {
  const name = opts.name.trim();
  const ownerEmail = opts.ownerEmail.trim().toLowerCase();
  if (name.length < 2) throw badRequest("Channel name required");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ownerEmail)) throw badRequest("A valid owner email is required");
  const slug = slugify(opts.slug?.trim() || name);
  if (!slug) throw badRequest("Could not derive a web address from that name — set a slug");

  let result: { id: string; change: TeamChange };
  try {
    result = await transaction(async (c) => {
      const { rows } = await c.query<{ id: string }>(
        `INSERT INTO channels
           (name, slug, genre, description, requires_premium, created_by, stream_key, review_status,
            approved_at, mode, created_via)
         VALUES ($1,$2,$3,$4,$5,$6, encode(gen_random_bytes(32),'hex'), $7::varchar,
                 CASE WHEN $7::varchar = 'approved' THEN NOW() END,
                 -- Every new channel starts as a playlist channel (the free
                 -- Partner plan); it becomes a live channel on Channel Pro.
                 'playlist', $8)
         RETURNING id`,
        [name, slug, opts.genre?.trim() || null, opts.description?.trim() || null,
         opts.requiresPremium ?? false, opts.actorId, opts.reviewStatus, opts.createdVia ?? "admin"]
      );
      const change = await addOrInviteToChannel(c, {
        channelId: rows[0].id, email: ownerEmail, role: "owner", actorId: opts.actorId,
      });
      return { id: rows[0].id, change };
    });
  } catch (err) {
    if ((err as { code?: string }).code === "23505") {
      throw badRequest("That web address is already used by another channel", "SLUG_TAKEN");
    }
    throw err;
  }
  // For a self-serve channel the owner already has an account, so this only
  // refreshes their role (they become a creator); no invite is sent.
  await afterTeamChange(result.change, { email: ownerEmail, role: "owner", channelName: name });
  return { id: result.id, slug, change: result.change };
}

export interface SetupStep {
  key: "profile" | "plan" | "payouts" | "agreement" | "content" | "review";
  done: boolean;
  required: boolean;
}

/** Where a channel is in its setup checklist. */
export async function setupState(channelId: string) {
  const { rows } = await query<{
    name: string; description: string | null; artwork_url: string | null; plan: string;
    plan_confirmed_at: Date | null; payouts_enabled: boolean; stripe_account_id: string | null;
    agreement_version: string | null; review_status: string; submitted_at: Date | null;
    videos: number; playlist_items: number;
  }>(
    `SELECT c.name, c.description, c.artwork_url, c.plan, c.plan_confirmed_at, c.payouts_enabled,
            c.stripe_account_id, c.agreement_version, c.review_status, c.submitted_at,
            (SELECT COUNT(*)::int FROM videos v
              WHERE v.status = 'ready'
                AND (v.channel_id = c.id OR EXISTS (
                  SELECT 1 FROM channel_members m WHERE m.user_id = v.creator_id AND m.channel_id = c.id))) AS videos,
            (SELECT COUNT(*)::int FROM channel_playlist_items p WHERE p.channel_id = c.id) AS playlist_items
       FROM channels c WHERE c.id = $1`,
    [channelId]
  );
  const c = rows[0];
  const steps: SetupStep[] = [
    { key: "profile", done: Boolean(c.description && c.artwork_url), required: true },
    { key: "plan", done: c.plan !== "partner" || Boolean(c.plan_confirmed_at), required: true },
    { key: "payouts", done: c.payouts_enabled, required: false },
    { key: "agreement", done: c.agreement_version === AGREEMENT_VERSION, required: true },
    { key: "content", done: c.videos > 0 || c.playlist_items > 0, required: true },
    { key: "review", done: c.review_status === "approved", required: true },
  ];
  const readyToSubmit = steps.filter((s) => s.required && s.key !== "review").every((s) => s.done);
  return {
    reviewStatus: c.review_status as "draft" | "submitted" | "approved",
    submittedAt: c.submitted_at,
    agreementVersion: AGREEMENT_VERSION,
    hasPayoutAccount: Boolean(c.stripe_account_id),
    steps,
    readyToSubmit,
  };
}

/** Tell the network's super admins a channel is waiting for review. */
export async function notifyAdminsSubmitted(channelId: string, channelName: string): Promise<void> {
  const { rows } = await query<{ email: string }>(
    "SELECT email FROM users WHERE role = 'super_admin' AND email IS NOT NULL"
  );
  const m = channelSubmittedAdminEmail(channelName, `${env.FRONTEND_URL}/admin/channels?review=${channelId}`);
  for (const r of rows) await sendEmail(r.email, m.subject, m.html, m.text);
}
