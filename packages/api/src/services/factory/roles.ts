/**
 * Factory RBAC. Platform super_admin holds every factory role. Other platform
 * staff (moderator, channel_manager) can read; writes need a grant in
 * factory_role_grants.
 */
import type { NextFunction, Response } from "express";
import { query } from "../../config/database";
import type { AuthedRequest } from "../../types";
import { forbidden, unauthorized } from "../../middleware/errorHandler";

export const FACTORY_ROLES = [
  "network_admin", "acquisition_manager", "copyright_reviewer", "video_editor",
  "production_manager", "programming_director", "advertising_manager",
  "transportation_partner", "screen_operator", "read_only_analyst",
] as const;
export type FactoryRole = (typeof FACTORY_ROLES)[number];

const STAFF = new Set(["moderator", "channel_manager", "super_admin"]);

export async function factoryRolesFor(userId: string, platformRole: string): Promise<FactoryRole[]> {
  if (platformRole === "super_admin") return [...FACTORY_ROLES];
  const { rows } = await query<{ role: FactoryRole }>(
    `SELECT role FROM factory_role_grants WHERE user_id = $1`,
    [userId]
  );
  return rows.map((r) => r.role);
}

export interface FactoryRequest extends AuthedRequest {
  factoryRoles?: FactoryRole[];
}

/** Any platform staff member, or anyone holding at least one factory grant. */
export async function requireFactoryAccess(req: FactoryRequest, _res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.user) throw unauthorized();
    const roles = await factoryRolesFor(req.user.id, req.user.role);
    if (!STAFF.has(req.user.role) && roles.length === 0) throw forbidden("Media Factory access required");
    req.factoryRoles = roles;
    next();
  } catch (err) {
    next(err);
  }
}

/** Require one of the listed factory roles (network_admin always passes). */
export function requireFactoryRole(...allowed: FactoryRole[]) {
  return (req: FactoryRequest, _res: Response, next: NextFunction): void => {
    const roles = req.factoryRoles ?? [];
    if (roles.includes("network_admin") || roles.some((r) => allowed.includes(r))) return next();
    next(forbidden(`Requires factory role: ${allowed.join(" or ")}`));
  };
}

export async function factoryAudit(
  req: AuthedRequest,
  action: string,
  targetType: string,
  targetId: string | null,
  data?: unknown
): Promise<void> {
  await query(
    `INSERT INTO audit_log (admin_id, action, target_type, target_id, new_values, ip_address, user_agent)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [req.user?.id ?? null, `factory.${action}`, targetType, targetId, data ? JSON.stringify(data) : null, req.ip ?? null, req.headers["user-agent"] ?? null]
  ).catch(() => undefined);
}
