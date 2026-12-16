import { UploadPartCommand, CreateMultipartUploadCommand } from "@aws-sdk/client-s3";
import { Worker, type Job } from "bullmq";
import { DRIVE_IMPORT_QUEUE, enqueueTranscode, type DriveImportJob } from "../config/queue";
import { bullConnection } from "../config/redis";
import { buckets, spacesClient } from "../config/storage";
import { query } from "../config/database";
import { logger } from "../config/logger";
import { driveBytes } from "../services/googleDrive";
import { abortMultipartUpload, completeMultipartUpload, planParts } from "../utils/s3";

// Copies a video from Google Drive to the uploads bucket in 64 MB pieces, then
// hands it to the normal processing queue. Nothing is written to disk and one
// piece is in memory at a time, so it runs beside the API.

const TRIES = 4;

async function piece(id: string, from: number, to: number): Promise<Buffer> {
  for (let n = 1; ; n++) {
    try {
      return await driveBytes(id, from, to);
    } catch (err) {
      if (n >= TRIES) throw err;
      await new Promise((r) => setTimeout(r, n * n * 1000));
    }
  }
}

export async function importFromDrive(job: Pick<Job<DriveImportJob>, "data" | "updateProgress">): Promise<void> {
  const { videoId, driveFileId, size, key, userId } = job.data;
  // Removed while it waited in line: nothing to do.
  const { rows } = await query<{ status: string }>("SELECT status FROM videos WHERE id = $1", [videoId]);
  if (rows[0]?.status !== "uploading") return;

  const { UploadId } = await spacesClient.send(
    new CreateMultipartUploadCommand({ Bucket: buckets.uploads, Key: key, ContentType: "video/mp4" })
  );
  try {
    const { partSize, partCount } = planParts(size);
    const parts: { ETag: string; PartNumber: number }[] = [];
    for (let i = 0; i < partCount; i++) {
      const body = await piece(driveFileId, i * partSize, Math.min(size, (i + 1) * partSize) - 1);
      const up = await spacesClient.send(
        new UploadPartCommand({ Bucket: buckets.uploads, Key: key, UploadId, PartNumber: i + 1, Body: body, ContentLength: body.length })
      );
      parts.push({ ETag: up.ETag!, PartNumber: i + 1 });
      await job.updateProgress(Math.round(((i + 1) / partCount) * 100));
    }
    await completeMultipartUpload(buckets.uploads, key, UploadId!, parts);
  } catch (err) {
    await abortMultipartUpload(buckets.uploads, key, UploadId!).catch(() => undefined);
    throw err;
  }
  await enqueueTranscode({ videoId, s3OriginalKey: key, userId });
}

export function startDriveImportWorker(): Worker<DriveImportJob> {
  const worker = new Worker<DriveImportJob>(DRIVE_IMPORT_QUEUE, importFromDrive, {
    connection: bullConnection,
    concurrency: 1,
    lockDuration: 5 * 60 * 1000,
  });
  worker.on("failed", (job, err) => {
    logger.error({ videoId: job?.data.videoId, err: err.message }, "Drive import failed");
    if (job && job.attemptsMade >= (job.opts.attempts ?? 1)) {
      void query(
        "UPDATE videos SET status = 'failed', import_error = $2, updated_at = NOW() WHERE id = $1 AND status = 'uploading'",
        [job.data.videoId, "The copy from Google Drive didn't finish. Check the file is still there and shared, then import it again."]
      ).catch(() => undefined);
    }
  });
  return worker;
}
