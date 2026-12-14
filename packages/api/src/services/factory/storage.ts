/**
 * Factory storage. Originals are written once and never overwritten.
 *
 * FACTORY_STORAGE_DRIVER=local   → files under FACTORY_LOCAL_ROOT (external SSD, Mac Studio)
 * FACTORY_STORAGE_DRIVER=spaces  → private objects in FACTORY_SPACES_BUCKET (S3 API)
 *
 * Key layout (hierarchy from the spec):
 *   original-sources/{assetId}/{sha256}.{ext}
 *   thumbnails/{assetId}/{fileId}.jpg
 *   copyright-documentation/{assetId}/…   (Phase 1: evidence is URLs/text)
 *   renders/{episodeId}/{renderJobId}.mp4
 *   captions/{episodeId}/{renderJobId}.{srt,vtt}
 */
import { createHmac, timingSafeEqual } from "crypto";
import { createReadStream, createWriteStream } from "fs";
import { pipeline } from "stream/promises";
import type { Readable } from "stream";
import { copyFile, mkdir, stat, statfs, access } from "fs/promises";
import { constants as fsc } from "fs";
import { dirname, join, resolve } from "path";
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { spacesClient } from "../../config/storage";
import { presignDownload } from "../../utils/s3";

export type StorageDriver = "local" | "spaces";

export const factoryStorage = {
  driver: (process.env.FACTORY_STORAGE_DRIVER === "spaces" ? "spaces" : "local") as StorageDriver,
  localRoot: resolve(process.env.FACTORY_LOCAL_ROOT ?? "/tmp/apex-factory/storage"),
  bucket: process.env.FACTORY_SPACES_BUCKET ?? "",
  workDir: resolve(process.env.FACTORY_WORK_DIR ?? "/tmp/apex-factory/work"),
};

export function originalKey(assetId: string, sha256: string, ext: string): string {
  const safeExt = ext.replace(/[^a-z0-9]/gi, "").slice(0, 8).toLowerCase() || "bin";
  return `original-sources/${assetId}/${sha256}.${safeExt}`;
}
export function thumbnailKey(assetId: string, fileId: string): string {
  return `thumbnails/${assetId}/${fileId}.jpg`;
}

function localPath(key: string): string {
  const p = resolve(join(factoryStorage.localRoot, key));
  if (!p.startsWith(factoryStorage.localRoot + "/")) throw new Error("Storage key escapes the storage root");
  return p;
}

async function exists(driver: StorageDriver, key: string): Promise<boolean> {
  if (driver === "local") {
    try { await access(localPath(key), fsc.F_OK); return true; } catch { return false; }
  }
  try {
    await spacesClient.send(new HeadObjectCommand({ Bucket: factoryStorage.bucket, Key: key }));
    return true;
  } catch { return false; }
}

/**
 * Store a local file under `key`. Refuses to overwrite: if the key already
 * exists the existing object is kept (keys are content-addressed, so it is the same bytes).
 */
export async function putFile(driver: StorageDriver, key: string, filePath: string, contentType: string): Promise<void> {
  if (await exists(driver, key)) return;
  if (driver === "local") {
    const dest = localPath(key);
    await mkdir(dirname(dest), { recursive: true });
    await copyFile(filePath, dest, fsc.COPYFILE_EXCL);
    return;
  }
  if (!factoryStorage.bucket) throw new Error("FACTORY_SPACES_BUCKET is not set");
  const { size } = await stat(filePath);
  await spacesClient.send(new PutObjectCommand({
    Bucket: factoryStorage.bucket, Key: key, Body: createReadStream(filePath),
    ContentLength: size, ContentType: contentType, ACL: "private",
  }));
}

function sign(key: string, exp: number): string {
  const secret = process.env.JWT_ACCESS_SECRET ?? "";
  return createHmac("sha256", secret).update(`${key}|${exp}`).digest("hex");
}

/** Short-lived (15 min) URL for previewing a stored file in the admin. */
export async function signedUrl(driver: StorageDriver, key: string, apiBase: string): Promise<string> {
  if (driver === "spaces") return presignDownload(key, 900, factoryStorage.bucket);
  const exp = Math.floor(Date.now() / 1000) + 900;
  return `${apiBase}/api/factory/files/local?key=${encodeURIComponent(key)}&exp=${exp}&sig=${sign(key, exp)}`;
}

export function verifyLocalSignature(key: string, exp: number, sig: string): boolean {
  if (!Number.isFinite(exp) || exp < Date.now() / 1000) return false;
  const want = Buffer.from(sign(key, exp), "hex");
  const got = Buffer.from(sig, "hex");
  return want.length === got.length && timingSafeEqual(want, got);
}

export function localFilePath(key: string): string {
  return localPath(key);
}

/** Free / total bytes where local storage lives (for the dashboard). */
export async function localDiskUsage(): Promise<{ freeBytes: number; totalBytes: number } | null> {
  try {
    await mkdir(factoryStorage.localRoot, { recursive: true });
    const s = await statfs(factoryStorage.localRoot);
    return { freeBytes: s.bavail * s.bsize, totalBytes: s.blocks * s.bsize };
  } catch {
    return null;
  }
}

export function renderKey(episodeId: string, renderJobId: string): string {
  return `renders/${episodeId}/${renderJobId}.mp4`;
}
export function captionKey(episodeId: string, renderJobId: string, ext: "srt" | "vtt"): string {
  return `captions/${episodeId}/${renderJobId}.${ext}`;
}

/**
 * A local path to read a stored object from. The local driver returns the file
 * in place (read-only use); the Spaces driver downloads it into `workPath`.
 */
export async function localCopyOf(driver: StorageDriver, key: string, workPath: string): Promise<string> {
  if (driver === "local") return localPath(key);
  if (!factoryStorage.bucket) throw new Error("FACTORY_SPACES_BUCKET is not set");
  await mkdir(dirname(workPath), { recursive: true });
  const obj = await spacesClient.send(new GetObjectCommand({ Bucket: factoryStorage.bucket, Key: key }));
  if (!obj.Body) throw new Error(`Stored object ${key} has no body`);
  await pipeline(obj.Body as Readable, createWriteStream(workPath));
  return workPath;
}
