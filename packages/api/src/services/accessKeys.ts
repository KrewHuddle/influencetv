import { createHash } from "node:crypto";
import { query } from "../config/database";
import type { AuthUser } from "../types";

/** Personal access keys ("itv_…"), made in Admin → Assistant. A key acts as its owner. */
export const hashKey = (key: string) => createHash("sha256").update(key).digest("hex");

export async function userForKey(key: string | undefined): Promise<AuthUser | null> {
  if (!key || !key.startsWith("itv_") || key.length > 200) return null;
  const { rows } = await query<{ key_id: string; id: string; email: string; role: AuthUser["role"]; subscription_plan: AuthUser["plan"]; stripe_account_id: string | null }>(
    `SELECT k.id AS key_id, u.id, u.email, u.role, u.subscription_plan, u.stripe_account_id
     FROM ai_access_keys k JOIN users u ON u.id = k.user_id
     WHERE k.key_hash = $1 AND k.revoked_at IS NULL AND u.is_active
       AND (u.suspended_until IS NULL OR u.suspended_until < NOW())`,
    [hashKey(key)]
  );
  const u = rows[0];
  if (!u) return null;
  void query("UPDATE ai_access_keys SET last_used_at = NOW() WHERE id = $1", [u.key_id]).catch(() => undefined);
  return { id: u.id, email: u.email, role: u.role, plan: u.subscription_plan, stripeAccountId: u.stripe_account_id };
}

