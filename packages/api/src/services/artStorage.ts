import { randomUUID } from "node:crypto";
import { lookup } from "node:dns/promises";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import type { Request } from "express";
import multer from "multer";
import { buckets, cdnUrl, spacesClient } from "../config/storage";
import { badRequest } from "../middleware/errorHandler";

// Artwork (channel and show posters and banners): an uploaded file, or an
// image copied from a public web address, stored with the network's own files.

export const ART_TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const ART_MAX = 10 * 1024 * 1024;
export const artUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: ART_MAX, files: 1 },
  fileFilter: (_req, file, cb) => cb(null, file.mimetype in ART_TYPES),
});

/** Fetch an image from a public https address (never a private or local one). */
export async function fetchPublicImage(raw: string): Promise<{ bytes: Buffer; type: string }> {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw badRequest("That isn't a valid web address");
  }
  if (u.protocol !== "https:") throw badRequest("The address must start with https://");
  const addrs = await lookup(u.hostname, { all: true }).catch(() => []);
  const priv = (a: string) =>
    /^(10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.|::1$|f[cd][0-9a-f]{2}:|fe80:)/i.test(a);
  if (addrs.length === 0 || addrs.some((a) => priv(a.address))) throw badRequest("That address can't be reached");
  const r = await fetch(u, { redirect: "error", signal: AbortSignal.timeout(15_000) }).catch(() => null);
  if (!r?.ok) throw badRequest("Couldn't download an image from that address");
  const type = (r.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (!(type in ART_TYPES)) throw badRequest("That address isn't a JPG, PNG or WebP image");
  const bytes = Buffer.from(await r.arrayBuffer());
  if (bytes.length > ART_MAX) throw badRequest("Images can be up to 10 MB");
  return { bytes, type };
}

/** The image in a request: a multipart "image" file, or { url } to copy. */
export async function imageFromRequest(req: Request): Promise<{ bytes: Buffer; type: string }> {
  if (req.file) return { bytes: req.file.buffer, type: req.file.mimetype };
  const url = (req.body as { url?: unknown } | undefined)?.url;
  if (typeof url === "string" && url.trim()) return fetchPublicImage(url.trim());
  throw badRequest("Choose a JPG, PNG or WebP image up to 10 MB");
}

/** Store an image under `prefix` and return its public address. */
export async function storeArt(prefix: string, bytes: Buffer, type: string): Promise<string> {
  const key = `${prefix}-${randomUUID()}.${ART_TYPES[type]}`;
  await spacesClient.send(
    new PutObjectCommand({
      Bucket: buckets.videos,
      Key: key,
      Body: bytes,
      ContentType: type,
      ACL: "public-read",
      CacheControl: "public, max-age=31536000, immutable",
    })
  );
  return cdnUrl(key);
}
