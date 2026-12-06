import type { PoolClient } from "pg";
import { ROLE_RANK, type UserRole } from "@apex/shared";
import { transaction } from "../config/database";
import { env } from "../config/env";
import { channelInviteEmail, sendEmail } from "../config/email";
import { clearUserCache } from "../middleware/auth";
import { badRequest } from "../middleware/errorHandler";

export type TeamRole = "owner" | "manager";

export interface TeamChange {
  /** `added`: an existing account joined the team. `invited`: no account yet. */
  status: "added" | "invited";
  userId?: string;
  /** A viewer account was raised to creator so it can upload. */
  promotedToCreator: boolean;
}

/** Uploading needs at least the creator role. Never lowers a role. */
async function ensureCreator(c: PoolClient, userId: string, role: UserRole): Promise<boolean> {
  if (ROLE_RANK[role] >= ROLE_RANK.creator) return false;
  await c.query("UPDATE users SET role = 'creator', updated_at = NOW() WHERE id = $1", [userId]);
  return true;
}

/**
 * Put `email` on a channel's team inside the caller's transaction. An existing
 * active account is added (or has its role changed) straight away; an unknown
 * email gets a pending invite instead. Call `afterTeamChange` once committed.
 */
export async function addOrInviteToChannel(
  c: PoolClient,
  opts: { channelId: string; email: string; role: TeamRole; actorId: string }
): Promise<TeamChange> {
  const email = opts.email.trim().toLowerCase();
  const found = await c.query<{ id: string; role: UserRole; is_active: boolean }>(
    "SELECT id, role, is_active FROM users WHERE LOWER(email) = $1",
    [email]
  );
  const user = found.rows[0];
  if (user && !user.is_active) {
    throw badRequest("That account is deactivated", "USER_INACTIVE");
  }

  if (!user) {
    await c.query(
      `INSERT INTO channel_invites (channel_id, email, role, invited_by)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (channel_id, email) DO UPDATE SET role = EXCLUDED.role`,
      [opts.channelId, email, opts.role, opts.actorId]
    );
    return { status: "invited", promotedToCreator: false };
  }

  const existing = await c.query<{ role: TeamRole }>(
    "SELECT role FROM channel_members WHERE channel_id = $1 AND user_id = $2 FOR UPDATE",
    [opts.channelId, user.id]
  );
  // Demoting the only owner would leave nobody able to manage the team.
  if (existing.rows[0]?.role === "owner" && opts.role !== "owner") {
    const owners = await c.query<{ n: string }>(
      "SELECT COUNT(*) AS n FROM channel_members WHERE channel_id = $1 AND role = 'owner'",
      [opts.channelId]
    );
    if (Number(owners.rows[0].n) <= 1) {
      throw badRequest("A channel needs at least one owner", "LAST_OWNER");
    }
  }
  await c.query(
    `INSERT INTO channel_members (channel_id, user_id, role, added_by)
     VALUES ($1,$2,$3,$4)
     ON CONFLICT (channel_id, user_id) DO UPDATE SET role = EXCLUDED.role`,
    [opts.channelId, user.id, opts.role, opts.actorId]
  );
  const promotedToCreator = await ensureCreator(c, user.id, user.role);
  return { status: "added", userId: user.id, promotedToCreator };
}

/** Post-commit side effects of `addOrInviteToChannel`: cache + invite email. */
export async function afterTeamChange(
  change: TeamChange,
  opts: { email: string; role: TeamRole; channelName: string }
): Promise<void> {
  if (change.promotedToCreator && change.userId) await clearUserCache(change.userId);
  if (change.status === "invited") {
    const email = opts.email.trim().toLowerCase();
    const url = `${env.FRONTEND_URL}/register?email=${encodeURIComponent(email)}`;
    const m = channelInviteEmail(opts.channelName, opts.role, url);
    await sendEmail(email, m.subject, m.html, m.text);
  }
}

/**
 * Turn every pending invite for a now-verified email into a team membership.
 * Call only once the account's email is proven (verification link or Google) —
 * otherwise anyone could claim a seat by registering with someone's address.
 */
export async function claimChannelInvites(userId: string, email: string): Promise<number> {
  let claimed = 0;
  let promoted = false;
  await transaction(async (c: PoolClient) => {
    const invites = await c.query<{ id: string; channel_id: string; role: TeamRole; invited_by: string | null }>(
      "DELETE FROM channel_invites WHERE email = $1 RETURNING id, channel_id, role, invited_by",
      [email.trim().toLowerCase()]
    );
    if (!invites.rowCount) return;
    for (const inv of invites.rows) {
      await c.query(
        `INSERT INTO channel_members (channel_id, user_id, role, added_by)
         VALUES ($1,$2,$3,$4) ON CONFLICT (channel_id, user_id) DO NOTHING`,
        [inv.channel_id, userId, inv.role, inv.invited_by]
      );
    }
    claimed = invites.rows.length;
    const u = await c.query<{ role: UserRole }>("SELECT role FROM users WHERE id = $1", [userId]);
    if (u.rows[0]) promoted = await ensureCreator(c, userId, u.rows[0].role);
  });
  if (promoted) await clearUserCache(userId);
  return claimed;
}
