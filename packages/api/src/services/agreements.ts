import { z } from "zod";
import type { Request } from "express";
import { query } from "../config/database";
import { badRequest } from "../middleware/errorHandler";

/**
 * Non-Exclusive Carriage Agreement + Morality & Content Standards (one version
 * for both). Bump when either page changes; keep packages/web/src/lib/agreements.ts
 * in step.
 */
export const CARRIAGE_VERSION = "2026-12-13.2";

export const signatureSchema = z.object({
  version: z.string(),
  signerName: z.string().trim().min(2, "Type your full name to sign").max(150),
  organization: z.string().trim().max(200).optional(),
});
export type Signature = z.infer<typeof signatureSchema>;

/** Validate a signature from a request body (throws a 400 if stale or missing). */
export function readSignature(body: unknown): Signature {
  const parsed = signatureSchema.safeParse(body);
  if (!parsed.success) throw badRequest(parsed.error.issues[0]?.message ?? "Sign the agreement to continue", "SIGNATURE_REQUIRED");
  if (parsed.data.version !== CARRIAGE_VERSION) {
    throw badRequest("Please read the latest agreement and sign again", "STALE_AGREEMENT");
  }
  return parsed.data;
}

/** Keep a signed record: who, for what, which version, when and from where. */
export async function recordAcceptance(
  req: Request,
  userId: string,
  sig: Signature,
  target: { channelId?: string; submissionId?: string }
): Promise<void> {
  await query(
    `INSERT INTO agreement_acceptances
       (user_id, channel_id, submission_id, agreement, version, signer_name, organization, ip, user_agent)
     VALUES ($1,$2,$3,'carriage+standards',$4,$5,$6,$7,$8)`,
    [
      userId,
      target.channelId ?? null,
      target.submissionId ?? null,
      sig.version,
      sig.signerName,
      sig.organization || null,
      (req.headers["x-forwarded-for"] as string | undefined)?.split(",")[0]?.trim() || req.ip || null,
      (req.headers["user-agent"] ?? "").slice(0, 300) || null,
    ]
  );
}
