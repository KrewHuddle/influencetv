import type { NextFunction, Response } from "express";
import { ROLE_RANK } from "@apex/shared";
import { query } from "../config/database";
import type { AuthedRequest, AuthUser } from "../types";
import { forbidden, notFound, unauthorized } from "./errorHandler";

/**
 * How the caller relates to one channel:
 *   staff   — network staff (moderator / channel_manager / super_admin): every channel
 *   owner   — channel_members row with role 'owner'
 *   manager — channel_members row with role 'manager'
 */
export type ChannelAccess = "staff" | "owner" | "manager";

export interface ChannelScopedRequest extends AuthedRequest {
  channelAccess?: ChannelAccess;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID_RE.test(v);

export const isNetworkStaff = (user: AuthUser): boolean =>
  ROLE_RANK[user.role] >= ROLE_RANK.moderator;

/** Resolve the caller's access to a channel, or null if they have none. */
export async function getChannelAccess(
  user: AuthUser,
  channelId: string
): Promise<ChannelAccess | null> {
  if (isNetworkStaff(user)) return "staff";
  const { rows } = await query<{ role: "owner" | "manager" }>(
    "SELECT role FROM channel_members WHERE channel_id = $1 AND user_id = $2",
    [channelId, user.id]
  );
  return rows[0]?.role ?? null;
}

/**
 * Require access to the channel named by `req.params[param]`. Sets
 * `req.channelAccess`. With `ownerOnly`, managers are refused (team changes);
 * of the staff roles only super_admin passes an owner-only check.
 */
export function requireChannelAccess(opts: { param?: string; ownerOnly?: boolean; allowSuspended?: boolean } = {}) {
  const { param = "channelId", ownerOnly = false, allowSuspended = false } = opts;
  return async (req: ChannelScopedRequest, _res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) throw unauthorized();
      const channelId = req.params[param];
      if (!isUuid(channelId)) throw notFound("Channel not found");

      const exists = await query<{ suspended: boolean }>(
        "SELECT (suspended_at IS NOT NULL) AS suspended FROM channels WHERE id = $1",
        [channelId]
      );
      if (!exists.rowCount) throw notFound("Channel not found");

      const access = await getChannelAccess(req.user, channelId);
      if (!access) throw forbidden("You don't manage this channel");
      if (ownerOnly) {
        const allowed =
          access === "owner" || (access === "staff" && req.user.role === "super_admin");
        if (!allowed) throw forbidden("Only a channel owner can do that");
      }
      // A suspended channel's studio is read-only for its team (billing excepted).
      if (exists.rows[0].suspended && access !== "staff" && !allowSuspended && req.method !== "GET") {
        throw forbidden("This channel is suspended, so changes are paused");
      }
      req.channelAccess = access;
      next();
    } catch (err) {
      next(err);
    }
  };
}

/**
 * The channel's library: videos uploaded by any member of the channel, plus
 * titles added to the channel directly (YouTube imports).
 * Returns the subset of `videoIds` that belong to it.
 */
export async function filterToChannelLibrary(
  channelId: string,
  videoIds: string[]
): Promise<Set<string>> {
  const ids = videoIds.filter(isUuid);
  if (ids.length === 0) return new Set();
  const { rows } = await query<{ id: string }>(
    `SELECT v.id FROM videos v
     WHERE v.id = ANY($2::uuid[])
       AND (v.channel_id = $1 OR EXISTS (
              SELECT 1 FROM channel_members m
              WHERE m.user_id = v.creator_id AND m.channel_id = $1))`,
    [channelId, ids]
  );
  return new Set(rows.map((r) => r.id));
}
