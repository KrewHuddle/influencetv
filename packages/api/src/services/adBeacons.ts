import { randomUUID } from "crypto";
import jwt from "jsonwebtoken";
import { query } from "../config/database";
import { env } from "../config/env";
import { adDecisionEngine, type AdContext, type AdSelection } from "./AdDecisionEngine";
import { adImpressionsTotal } from "../config/metrics";

/**
 * Count-on-play for ads. Instead of counting an ad when it is handed to a
 * player, the player gets a signed beacon URL per ad and calls it when the ad
 * starts playing. The beacon says which campaign, which creative, and who to
 * credit (a live channel or an on-demand video), so it can't be pointed
 * somewhere else, and each beacon counts once.
 */
const AUDIENCE = "ad-beacon";
const TTL = "12h";

interface BeaconClaims {
  c: string;            // campaign id
  v: string;            // creative video id
  x: AdContext;         // linear | vod
  r: string | null;     // credited channel (linear) or video (vod)
  p: string;            // placement for metrics
}

export function beaconToken(s: AdSelection, context: AdContext, refId: string | null, placement: string): string {
  const claims: BeaconClaims = { c: s.campaignId, v: s.creativeVideoId, x: context, r: refId, p: placement };
  return jwt.sign(claims, env.JWT_ACCESS_SECRET, { audience: AUDIENCE, expiresIn: TTL, jwtid: randomUUID() });
}

export const beaconPath = (token: string) => `/api/ads/beacon?t=${encodeURIComponent(token)}`;

/** Count one played ad. Returns true if it was counted (false: bad, expired or already counted). */
export async function recordBeacon(token: string): Promise<boolean> {
  let claims: BeaconClaims & { jti?: string };
  try {
    claims = jwt.verify(token, env.JWT_ACCESS_SECRET, { audience: AUDIENCE }) as BeaconClaims & { jti?: string };
  } catch {
    return false;
  }
  if (!claims.jti || !claims.c) return false;
  const seen = await query("INSERT INTO ad_beacons_seen (jti) VALUES ($1) ON CONFLICT DO NOTHING", [claims.jti]);
  if (!seen.rowCount) return false;

  const camp = await query<{ cpm_cents: number; advertiser_name: string | null }>(
    "SELECT cpm_cents, advertiser_name FROM ad_campaigns WHERE id = $1",
    [claims.c]
  );
  const row = camp.rows[0];
  if (!row) return false;
  await adDecisionEngine.recordImpressions(
    [{
      campaignId: claims.c,
      advertiserName: row.advertiser_name,
      creativeVideoId: claims.v,
      hlsUrl: null,
      s3OriginalKey: null,
      s3MezzanineKey: null,
      durationSeconds: 0,
      cpmCents: row.cpm_cents,
    }],
    1,
    claims.x,
    claims.r
  );
  adImpressionsTotal.inc({ placement: claims.p }, 1);
  return true;
}

/** Forget beacons older than their lifetime (they can't verify any more anyway). */
export async function pruneBeacons(): Promise<void> {
  await query("DELETE FROM ad_beacons_seen WHERE created_at < NOW() - INTERVAL '2 days'").catch(() => undefined);
}
