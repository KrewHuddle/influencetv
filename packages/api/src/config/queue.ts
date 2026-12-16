import { Queue } from "bullmq";
import { bullConnection } from "./redis";

export const TRANSCODE_QUEUE = "video-transcoding";

export interface TranscodeJob {
  videoId: string;
  s3OriginalKey: string;
  userId: string;
  /** Swapping a YouTube title for its original file: the YouTube version
   *  stays on the air until the file is ready, and stays if it fails. */
  replace?: boolean;
}

export const transcodeQueue = new Queue<TranscodeJob, void, string>(
  TRANSCODE_QUEUE,
  {
  connection: bullConnection,
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: "exponential", delay: 5000 },
    removeOnComplete: 100,
    removeOnFail: 500,
  },
});

export async function enqueueTranscode(job: TranscodeJob): Promise<void> {
  await transcodeQueue.add("transcode", job, { jobId: job.videoId });
}

// ─── Copying videos in from Google Drive ───
export const DRIVE_IMPORT_QUEUE = "drive-import";
export interface DriveImportJob { videoId: string; driveFileId: string; size: number; key: string; userId: string }
export const driveImportQueue = new Queue<DriveImportJob, void, string>(DRIVE_IMPORT_QUEUE, {
  connection: bullConnection,
  defaultJobOptions: { attempts: 3, backoff: { type: "exponential", delay: 30_000 }, removeOnComplete: 200, removeOnFail: 500 },
});
export async function enqueueDriveImport(job: DriveImportJob): Promise<void> {
  await driveImportQueue.add("import", job, { jobId: job.videoId });
}

// ─── Flash-sale scheduling ───
export const FLASH_SALE_QUEUE = "flash-sale";

export interface FlashSaleJob {
  flashSaleId: string;
  channelId: string | null;
  phase: "start" | "end";
}

export const flashSaleQueue = new Queue<FlashSaleJob, void, string>(
  FLASH_SALE_QUEUE,
  { connection: bullConnection }
);

/** Schedule start + end jobs for a flash sale at absolute delays (ms). */
export async function scheduleFlashSale(
  flashSaleId: string,
  channelId: string | null,
  startDelayMs: number,
  endDelayMs: number
): Promise<void> {
  await flashSaleQueue.add(
    "start",
    { flashSaleId, channelId, phase: "start" },
    { delay: Math.max(0, startDelayMs), jobId: `${flashSaleId}:start` }
  );
  await flashSaleQueue.add(
    "end",
    { flashSaleId, channelId, phase: "end" },
    { delay: Math.max(0, endDelayMs), jobId: `${flashSaleId}:end` }
  );
}

// ─── Haggle live-auction settlement ───
export const HAGGLE_SETTLEMENT_QUEUE = "haggle-settlement";
export const HAGGLE_PAYMENT_RETRY_QUEUE = "haggle-payment-retry";

export interface HaggleSettlementJob {
  auctionId: string;
}
export interface HagglePaymentRetryJob {
  auctionId: string;
  winnerId: string;
  amountCents: number;
}

export const haggleSettlementQueue = new Queue<HaggleSettlementJob, void, string>(
  HAGGLE_SETTLEMENT_QUEUE,
  { connection: bullConnection }
);
export const hagglePaymentRetryQueue = new Queue<HagglePaymentRetryJob, void, string>(
  HAGGLE_PAYMENT_RETRY_QUEUE,
  { connection: bullConnection }
);

/** Settle an auction `delayMs` from now (its duration). Idempotent by jobId. */
export async function scheduleHaggleSettlement(
  auctionId: string,
  delayMs: number
): Promise<void> {
  await haggleSettlementQueue.add(
    "settle",
    { auctionId },
    { delay: Math.max(0, delayMs), jobId: `settle:${auctionId}`, removeOnComplete: true }
  );
}

/** Retry a failed winner charge after `delayMs`. */
export async function scheduleHagglePaymentRetry(
  auctionId: string,
  winnerId: string,
  amountCents: number,
  delayMs: number
): Promise<void> {
  await hagglePaymentRetryQueue.add(
    "retry",
    { auctionId, winnerId, amountCents },
    { delay: Math.max(0, delayMs), jobId: `retry:${auctionId}`, removeOnComplete: true }
  );
}

// ─── Media Factory acquisition (downloads) ───
export const FACTORY_ACQUISITION_QUEUE = "factory-acquisition";

export interface FactoryAcquisitionJob {
  acquisitionJobId: string;
}

export const factoryAcquisitionQueue = new Queue<FactoryAcquisitionJob, void, string>(
  FACTORY_ACQUISITION_QUEUE,
  {
    connection: bullConnection,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: "exponential", delay: 30_000 },
      removeOnComplete: 500,
      removeOnFail: 1000,
    },
  }
);

/** Queue (or schedule) a download. `attempt` keeps retried jobs distinct in BullMQ. */
export async function enqueueAcquisition(
  acquisitionJobId: string,
  opts: { delayMs?: number; priority?: number; attempt?: number } = {}
): Promise<void> {
  await factoryAcquisitionQueue.add(
    "acquire",
    { acquisitionJobId },
    {
      jobId: `${acquisitionJobId}-${opts.attempt ?? 0}`,
      delay: Math.max(0, opts.delayMs ?? 0),
      priority: opts.priority,
    }
  );
}

// ─── Media Factory Phase 2: analysis and render ───
export const FACTORY_ANALYSIS_QUEUE = "factory-analysis";
export const FACTORY_RENDER_QUEUE = "factory-render";

export interface FactoryAnalysisJob { analysisId: string }
export interface FactoryRenderJob { renderJobId: string }

const productionJobOptions = {
  attempts: 2,
  backoff: { type: "exponential" as const, delay: 60_000 },
  removeOnComplete: 500,
  removeOnFail: 1000,
};

export const factoryAnalysisQueue = new Queue<FactoryAnalysisJob, void, string>(
  FACTORY_ANALYSIS_QUEUE, { connection: bullConnection, defaultJobOptions: productionJobOptions }
);
export const factoryRenderQueue = new Queue<FactoryRenderJob, void, string>(
  FACTORY_RENDER_QUEUE, { connection: bullConnection, defaultJobOptions: productionJobOptions }
);

export async function enqueueAnalysis(analysisId: string): Promise<void> {
  await factoryAnalysisQueue.add("analyze", { analysisId }, { jobId: analysisId });
}

/** `attempt` keeps a retried render distinct in BullMQ. */
export async function enqueueRender(renderJobId: string, attempt = 0): Promise<void> {
  await factoryRenderQueue.add("render", { renderJobId }, { jobId: `${renderJobId}-${attempt}` });
}

// ─── Media Factory Phase 3: publishing approved episodes as videos ───
export const FACTORY_PUBLISH_QUEUE = "factory-publish";
export interface FactoryPublishJob { videoId: string; renderJobId: string; userId: string }
export const factoryPublishQueue = new Queue<FactoryPublishJob, void, string>(
  FACTORY_PUBLISH_QUEUE, { connection: bullConnection, defaultJobOptions: productionJobOptions }
);
/** One job per video and render; `attempt` keeps a retry distinct. */
export async function enqueuePublish(job: FactoryPublishJob, attempt = 0): Promise<void> {
  await factoryPublishQueue.add("publish", job, { jobId: `${job.videoId}-${job.renderJobId}-${attempt}` });
}

// ─── Media Factory: batch pipeline runs (one tick advances a run one step) ───
export const FACTORY_PIPELINE_QUEUE = "factory-pipeline";
export interface FactoryPipelineJob { runId: string }
export const factoryPipelineQueue = new Queue<FactoryPipelineJob, void, string>(
  FACTORY_PIPELINE_QUEUE, { connection: bullConnection, defaultJobOptions: { attempts: 1, removeOnComplete: 1000, removeOnFail: 1000 } }
);
/** `tick` is the run's tick counter, so a tick scheduled twice runs once. */
export async function enqueuePipelineTick(runId: string, tick: number, delayMs = 0): Promise<void> {
  await factoryPipelineQueue.add("tick", { runId }, { jobId: `${runId}-${tick}`, delay: delayMs });
}
