/**
 * Copyright & rights workflow. The rules here are the compliance gate; the UI
 * only reflects them.
 *
 * - Only a human with copyright_reviewer (or network_admin / super_admin) can
 *   move a record into an approved_* status.
 * - Approval requires: release date, country, ≥1 piece of evidence that is not
 *   a source claim or AI summary, and the commercial / derivative / streaming /
 *   ad-supported permissions answered.
 * - Publishing anywhere calls assertPublishable().
 */
import type { PoolClient } from "pg";
import { query } from "../../config/database";

export const COPYRIGHT_STATUSES = [
  "discovered", "unverified", "research_required", "pending_review",
  "approved_public_domain", "approved_commercial_license", "approved_with_restrictions",
  "rejected", "expired_permission",
] as const;
export type CopyrightStatus = (typeof COPYRIGHT_STATUSES)[number];

export const APPROVED: CopyrightStatus[] = ["approved_public_domain", "approved_commercial_license", "approved_with_restrictions"];

/** Allowed manual transitions (approval/rejection go through review endpoints). */
const TRANSITIONS: Record<CopyrightStatus, CopyrightStatus[]> = {
  discovered: ["unverified", "research_required", "pending_review", "rejected"],
  unverified: ["research_required", "pending_review", "rejected"],
  research_required: ["unverified", "pending_review", "rejected"],
  pending_review: ["research_required", ...APPROVED, "rejected"],
  approved_public_domain: ["research_required", "rejected", "expired_permission"],
  approved_commercial_license: ["research_required", "rejected", "expired_permission"],
  approved_with_restrictions: ["research_required", "rejected", "expired_permission"],
  rejected: ["research_required"],
  expired_permission: ["research_required", "pending_review"],
};

export function canTransition(from: CopyrightStatus, to: CopyrightStatus): boolean {
  return TRANSITIONS[from]?.includes(to) ?? false;
}

export interface CopyrightRecordRow {
  id: string;
  asset_id: string;
  status: CopyrightStatus;
  original_release_date: string | null;
  country_of_origin: string | null;
  commercial_use: boolean | null;
  derivative_works: boolean | null;
  streaming: boolean | null;
  ad_supported: boolean | null;
  public_domain_basis: string | null;
  license_type: string | null;
  geographic_restrictions: string | null;
  permission_expires_at: string | null;
}

/** Missing items that block approval. Empty array = approvable. */
export function approvalBlockers(
  rec: CopyrightRecordRow,
  evidenceCount: number,
  target: CopyrightStatus
): string[] {
  const b: string[] = [];
  if (!rec.original_release_date) b.push("Original release date");
  if (!rec.country_of_origin) b.push("Country of origin");
  if (evidenceCount < 1) b.push("At least one piece of supporting evidence (source claims and AI summaries don't count)");
  for (const [k, label] of [
    ["commercial_use", "Commercial-use permission"],
    ["derivative_works", "Derivative-work permission"],
    ["streaming", "Streaming permission"],
    ["ad_supported", "Advertising-supported distribution permission"],
  ] as const) {
    if (rec[k] === null) b.push(label);
  }
  if (target === "approved_public_domain" && !rec.public_domain_basis) b.push("Public-domain basis");
  if (target === "approved_commercial_license" && !rec.license_type) b.push("License type");
  if (rec.ad_supported === false || rec.derivative_works === false || rec.streaming === false) {
    if (target !== "approved_with_restrictions") {
      b.push("A denied permission requires 'approved with restrictions'");
    }
  }
  return b;
}

export async function evidenceCount(recordId: string, client?: PoolClient): Promise<number> {
  const q = client ? client.query.bind(client) : query;
  const { rows } = await q<{ n: string }>(
    `SELECT COUNT(*)::text AS n FROM rights_evidence WHERE copyright_record_id = $1 AND counts_as_evidence`,
    [recordId]
  );
  return Number(rows[0]?.n ?? 0);
}

export class NotPublishableError extends Error {
  constructor(readonly reasons: string[]) {
    super(`Not cleared for publishing: ${reasons.join("; ")}`);
  }
}

/**
 * Throws unless the asset's rights allow edited, ad-supported streaming.
 * Every render-for-distribution and publish path must call this.
 */
export async function assertPublishable(assetId: string, opts: { territory?: string; platform?: string } = {}): Promise<void> {
  const { rows } = await query<CopyrightRecordRow>(`SELECT * FROM copyright_records WHERE asset_id = $1`, [assetId]);
  const rec = rows[0];
  const reasons: string[] = [];
  if (!rec) throw new NotPublishableError(["No copyright record"]);
  if (!APPROVED.includes(rec.status)) reasons.push(`Rights status is ${rec.status}`);
  if (rec.permission_expires_at && new Date(rec.permission_expires_at) < new Date()) reasons.push("Permission expired");
  if (rec.streaming !== true) reasons.push("Streaming not permitted");
  if (rec.derivative_works !== true) reasons.push("Derivative works not permitted");
  if (rec.ad_supported !== true) reasons.push("Ad-supported distribution not permitted");
  if (opts.territory) {
    const { rows: r } = await query<{ allowed: boolean; platforms: string[] }>(
      `SELECT allowed, platforms FROM license_restrictions WHERE copyright_record_id = $1 AND territory IN ($2, 'WW')
       ORDER BY (territory = 'WW')`,
      [rec.id, opts.territory.toUpperCase()]
    );
    const rule = r.find((x) => x.platforms.length === 0 || (opts.platform && x.platforms.includes(opts.platform)));
    if (rule && !rule.allowed) reasons.push(`Not permitted in ${opts.territory}`);
  }
  if (reasons.length) throw new NotPublishableError(reasons);
}

/**
 * Why this asset can't be edited and rendered yet (empty when it can). Rendering
 * makes a derivative work, so it needs approved rights that allow derivatives.
 * Approving an episode for distribution additionally requires assertPublishable().
 */
export async function productionBlockers(assetId: string): Promise<string[]> {
  const { rows } = await query<CopyrightRecordRow>(`SELECT * FROM copyright_records WHERE asset_id = $1`, [assetId]);
  const rec = rows[0];
  if (!rec) return ["No copyright record"];
  const reasons: string[] = [];
  if (!APPROVED.includes(rec.status)) reasons.push(`Rights status is ${rec.status}`);
  if (rec.permission_expires_at && new Date(rec.permission_expires_at) < new Date()) reasons.push("Permission expired");
  if (rec.derivative_works !== true) reasons.push("Derivative works not permitted");
  return reasons;
}
