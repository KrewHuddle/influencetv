import {
  AbortMultipartUploadCommand,
  CreateMultipartUploadCommand,
  GetBucketCorsCommand,
  PutBucketCorsCommand,
  type CORSRule,
  CompleteMultipartUploadCommand,
  UploadPartCommand,
  GetObjectCommand,
  PutObjectCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { createReadStream, createWriteStream } from "fs";
import { readFile, stat } from "fs/promises";
import { pipeline } from "stream/promises";
import type { Readable } from "stream";
import { spacesClient, buckets } from "../config/storage";

const PRESIGN_TTL = 3600; // 1h

/** Presigned GET URL for a stored digital asset. */
export async function presignDownload(
  key: string,
  expiresSeconds = PRESIGN_TTL,
  bucket: string = buckets.assets
): Promise<string> {
  return getSignedUrl(
    spacesClient,
    new GetObjectCommand({ Bucket: bucket, Key: key }),
    { expiresIn: expiresSeconds }
  );
}

/** Presigned PUT URL so a browser can upload one private file straight to storage. */
export async function presignUpload(
  key: string,
  contentType: string,
  expiresSeconds = PRESIGN_TTL,
  bucket: string = buckets.assets
): Promise<string> {
  return getSignedUrl(
    spacesClient,
    new PutObjectCommand({ Bucket: bucket, Key: key, ContentType: contentType, ACL: "private" }),
    { expiresIn: expiresSeconds }
  );
}

/** Presigned GET URL that downloads under a given file name. */
export async function presignNamedDownload(
  key: string,
  fileName: string,
  expiresSeconds = PRESIGN_TTL,
  bucket: string = buckets.assets
): Promise<string> {
  const safe = fileName.replace(/[^\w .-]+/g, "_").slice(0, 150) || "download";
  return getSignedUrl(
    spacesClient,
    new GetObjectCommand({ Bucket: bucket, Key: key, ResponseContentDisposition: `attachment; filename="${safe}"` }),
    { expiresIn: expiresSeconds }
  );
}

export interface PresignedPart {
  partNumber: number;
  url: string;
}

/** Start a multipart upload and presign `partCount` part URLs. */
export async function createMultipartUpload(
  bucket: string,
  key: string,
  contentType: string,
  partCount = 10
): Promise<{ uploadId: string; parts: PresignedPart[] }> {
  const created = await spacesClient.send(
    new CreateMultipartUploadCommand({
      Bucket: bucket,
      Key: key,
      ContentType: contentType,
    })
  );
  const uploadId = created.UploadId!;
  const parts: PresignedPart[] = [];
  for (let n = 1; n <= partCount; n++) {
    const url = await getSignedUrl(
      spacesClient,
      new UploadPartCommand({
        Bucket: bucket,
        Key: key,
        UploadId: uploadId,
        PartNumber: n,
      }),
      { expiresIn: PRESIGN_TTL }
    );
    parts.push({ partNumber: n, url });
  }
  return { uploadId, parts };
}

/** Largest video a creator can upload. */
export const MAX_VIDEO_BYTES = 10 * 1024 ** 3; // 10 GB
const MIN_PART = 64 * 1024 ** 2; // 64 MB
const PART_URL_TTL = 12 * 3600; // a 10 GB upload on a slow line can take hours

/** Part size and count for a browser upload straight to Spaces. */
export function planParts(size: number): { partSize: number; partCount: number } {
  const partSize = Math.max(MIN_PART, Math.ceil(size / 9000));
  return { partSize, partCount: Math.max(1, Math.ceil(size / partSize)) };
}

/** Start a multipart upload sized for `size` bytes and presign every part. */
export async function startSizedMultipart(
  bucket: string,
  key: string,
  contentType: string,
  size: number
): Promise<{ uploadId: string; partSize: number; parts: PresignedPart[] }> {
  const { partSize, partCount } = planParts(size);
  const created = await spacesClient.send(
    new CreateMultipartUploadCommand({ Bucket: bucket, Key: key, ContentType: contentType })
  );
  const uploadId = created.UploadId!;
  const parts = await Promise.all(
    Array.from({ length: partCount }, async (_, i) => ({
      partNumber: i + 1,
      url: await getSignedUrl(
        spacesClient,
        new UploadPartCommand({ Bucket: bucket, Key: key, UploadId: uploadId, PartNumber: i + 1 }),
        { expiresIn: PART_URL_TTL }
      ),
    }))
  );
  return { uploadId, partSize, parts };
}

export async function abortMultipartUpload(bucket: string, key: string, uploadId: string): Promise<void> {
  await spacesClient.send(new AbortMultipartUploadCommand({ Bucket: bucket, Key: key, UploadId: uploadId }));
}

/**
 * Let browsers PUT upload parts straight to the uploads bucket from our
 * sites and read each part's ETag. Adds the rule once; keeps any others.
 */
export async function ensureUploadCors(bucket: string, origins: string[]): Promise<void> {
  let rules: CORSRule[] = [];
  try {
    rules = (await spacesClient.send(new GetBucketCorsCommand({ Bucket: bucket }))).CORSRules ?? [];
  } catch {
    rules = []; // no CORS set yet
  }
  const has = rules.some(
    (r) =>
      r.AllowedMethods?.includes("PUT") &&
      r.ExposeHeaders?.some((h) => h.toLowerCase() === "etag") &&
      origins.every((o) => r.AllowedOrigins?.includes(o))
  );
  if (has) return;
  rules.push({
    AllowedOrigins: origins,
    AllowedMethods: ["PUT"],
    AllowedHeaders: ["*"],
    ExposeHeaders: ["ETag"],
    MaxAgeSeconds: 3600,
  });
  await spacesClient.send(new PutBucketCorsCommand({ Bucket: bucket, CORSConfiguration: { CORSRules: rules } }));
}

export async function completeMultipartUpload(
  bucket: string,
  key: string,
  uploadId: string,
  parts: Array<{ ETag: string; PartNumber: number }>
): Promise<void> {
  await spacesClient.send(
    new CompleteMultipartUploadCommand({
      Bucket: bucket,
      Key: key,
      UploadId: uploadId,
      MultipartUpload: {
        Parts: parts.sort((a, b) => a.PartNumber - b.PartNumber),
      },
    })
  );
}

/** Upload a local file to S3. Streams the body from disk. */
export async function uploadFile(
  bucket: string,
  key: string,
  filePath: string,
  contentType: string,
  acl: "public-read" | "private" = "private"
): Promise<void> {
  const { size } = await stat(filePath);
  await spacesClient.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: createReadStream(filePath),
      ContentLength: size,
      ContentType: contentType,
      ACL: acl,
    })
  );
}

/** Read a whole S3-bound local file into a Buffer (for Rekognition, etc.). */
export async function readFileBytes(filePath: string): Promise<Buffer> {
  return readFile(filePath);
}

/** Stream an S3 object to a local file path. */
export async function downloadToFile(
  bucket: string,
  key: string,
  destPath: string
): Promise<void> {
  const res = await spacesClient.send(
    new GetObjectCommand({ Bucket: bucket, Key: key })
  );
  await pipeline(res.Body as Readable, createWriteStream(destPath));
}
