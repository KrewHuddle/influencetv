/**
 * Every 5 minutes, records how many people are on each live channel: the
 * players that checked in within the last 90 seconds, or the website's live
 * socket count, whichever is higher. Gives peak and average live viewers.
 */
import { query } from "../config/database";
import { redisClient } from "../config/redis";
import { logger } from "../config/logger";
import { syncMoneyIfDue } from "./moneySync";
import { sellerPayoutSweep } from "./sellerPayouts";
import { runEventReminders } from "./haggleEvents";
import { printifySweep } from "./printify";
import { haggleTvSweep } from "./haggleTv";
import { settleProductCards } from "./productCards";

const EVERY_MS = 5 * 60_000;

export async function sampleViewers(): Promise<void> {
  const got = await redisClient.set("viewer-samples:lock", "1", "EX", 240, "NX");
  if (!got) return;
  await query(
    `INSERT INTO channel_viewer_samples (channel_id, at, viewers)
     SELECT c.id, date_trunc('minute', NOW()), GREATEST(COALESCE(b.n, 0), COALESCE(c.viewer_count, 0))
       FROM channels c
       LEFT JOIN (SELECT channel_id, COUNT(*)::int AS n FROM watch_sessions
                   WHERE kind = 'live' AND last_seen_at > NOW() - INTERVAL '90 seconds' AND channel_id IS NOT NULL
                   GROUP BY channel_id) b ON b.channel_id = c.id
      WHERE COALESCE(b.n, 0) > 0 OR COALESCE(c.viewer_count, 0) > 0
     ON CONFLICT DO NOTHING`
  );
}

export function startAnalyticsJobs(): void {
  const tick = () => {
    sampleViewers().catch((err) => logger.warn({ err }, "viewer sample failed"));
    syncMoneyIfDue().catch(() => undefined);
    sellerPayoutSweep().catch((err) => logger.warn({ err }, "seller payout sweep failed"));
    printifySweep().catch((err) => logger.warn({ err }, "printify sweep failed"));
    settleProductCards().catch((err) => logger.warn({ err }, "product card settlement failed"));
  };
  setTimeout(tick, 30_000);
  setInterval(tick, EVERY_MS).unref();
  // Haggle TV turns end on the minute, not up to five minutes late.
  setInterval(() => haggleTvSweep().catch((err) => logger.warn({ err }, "haggle tv sweep failed")), 60_000).unref();
  // Event reminders (day before, hour before, at the start) go out on the minute.
  setInterval(() => runEventReminders().catch((err) => logger.warn({ err }, "event reminders failed")), 60_000).unref();
}
