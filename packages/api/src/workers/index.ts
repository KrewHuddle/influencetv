import { Worker } from "bullmq";
import { assertDbConnection } from "../config/database";
import { backfillYouTubeOrientation } from "../services/youtube";
import { startTranscodeWorker } from "./transcodeWorker";
import { startFlashSaleWorker } from "./flashSaleWorker";
import { startHaggleWorkers } from "./haggleWorker";
import { startDriveImportWorker } from "./driveImportWorker";
import { releaseDue } from "../services/releases";
import { startFactoryAcquisitionWorker } from "./factoryAcquisitionWorker";
import { startFactoryProductionWorkers } from "./factoryProductionWorker";
import { startWorkerMetricsServer } from "./metricsServer";
import { logger } from "../config/logger";
import { enforceNonPayment } from "../services/channelStatus";
import { runMonthlyPayouts } from "../services/payouts";
import { pruneBeacons } from "../services/adBeacons";
import { expireComps } from "../services/billingHub";
import { enforceAllPlanLimits } from "../services/planLimits";
import { syncAllAutoPlaylists } from "../services/autoPlaylists";
import { sendSetupReminders } from "../services/onboardingReminders";

/**
 * Combined worker host (API droplet). Always runs the lightweight flash-sale
 * worker. Runs the transcode worker too UNLESS RUN_TRANSCODE_IN_MAIN_WORKER is
 * "false" — set that on the API host once a dedicated transcode droplet runs
 * `worker:transcode`, to move the heavy ffmpeg CPU load off the API (Phase 6.3).
 */
async function main(): Promise<void> {
  await assertDbConnection();

  const workers: Worker[] = [startFlashSaleWorker(), ...startHaggleWorkers(), startDriveImportWorker()];
  const transcodeHere = process.env.RUN_TRANSCODE_IN_MAIN_WORKER !== "false";
  if (transcodeHere) workers.push(startTranscodeWorker());
  // Media Factory downloads: opt-in, since they use disk and bandwidth.
  if (process.env.FACTORY_WORKER === "true") workers.push(startFactoryAcquisitionWorker());
  // Media Factory analysis + renders: opt-in, CPU heavy (ffmpeg, whisper.cpp).
  if (process.env.FACTORY_PRODUCTION_WORKER === "true") workers.push(...startFactoryProductionWorkers());

  startWorkerMetricsServer();
  logger.info({ transcodeHere }, "Apex workers running");

  // One-off catch-up on each start: record the shape of YouTube titles
  // imported before it was stored. Never blocks or fails the workers.
  backfillYouTubeOrientation()
    .then((n) => n > 0 && logger.info({ settled: n }, "YouTube orientation backfilled"))
    .catch((err) => logger.warn({ err: (err as Error).message }, "YouTube orientation backfill skipped"));

  // Automatic playlist channels (Transit TV) pick up new videos: now, then hourly.
  const syncAuto = () =>
    syncAllAutoPlaylists()
      .then((n) => (n.added || n.removed) && logger.info(n, "Automatic playlists updated"))
      .catch((err) => logger.warn({ err: (err as Error).message }, "Automatic playlist sync failed"));
  void syncAuto();

  // Hourly: paid channels past their payment grace period get the network's
  // non-payment rule (move to the free plan, or suspend).
  const nonPayment = setInterval(() => {
    enforceNonPayment()
      .then((n) => n > 0 && logger.info({ channels: n }, "Non-payment rule applied"))
      .catch((err) => logger.warn({ err: (err as Error).message }, "Non-payment check failed"));
    // Free comps whose end date has passed go back to the free plan.
    expireComps()
      .then((n) => n > 0 && logger.info({ channels: n }, "Comps ended"))
      .catch((err) => logger.warn({ err: (err as Error).message }, "Comp expiry failed"));
    void syncAuto();
    // Any live channel whose plan no longer includes it becomes a playlist channel.
    enforceAllPlanLimits()
      .then((n) => n > 0 && logger.info({ channels: n }, "Plan limits applied"))
      .catch((err) => logger.warn({ err: (err as Error).message }, "Plan limit check failed"));
    // Reminders for channels whose setup is unfinished.
    sendSetupReminders()
      .then((n) => n > 0 && logger.info({ channels: n }, "Setup reminders sent"))
      .catch((err) => logger.warn({ err: (err as Error).message }, "Setup reminders failed"));
    // Played-ad beacons are single-use for 12h; drop old ones.
    void pruneBeacons();
    // On the 1st: pay channels their ad share (once a month).
    runMonthlyPayouts()
      .then((r) => r && logger.info({ payouts: r.length, paid: r.filter((x) => x.status === "paid").length }, "Monthly channel payouts"))
      .catch((err) => logger.warn({ err: (err as Error).message }, "Monthly payouts failed"));
  }, 60 * 60 * 1000);

  // Every 30 seconds: release videos whose time has come.
  const release = () =>
    releaseDue()
      .then((n) => n > 0 && logger.info({ videos: n }, "Scheduled videos released"))
      .catch((err) => logger.warn({ err: (err as Error).message }, "Scheduled release failed"));
  void release();
  const releases = setInterval(() => void release(), 30_000);

  let shuttingDown = false;
  const shutdown = async (sig: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ sig }, "Draining workers");
    clearInterval(nonPayment);
    clearInterval(releases);
    await Promise.all(workers.map((w) => w.close()));
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

main().catch((err) => {
  logger.fatal({ err }, "Worker boot failed");
  process.exit(1);
});
