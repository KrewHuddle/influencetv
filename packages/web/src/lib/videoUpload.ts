import { api } from "@/lib/api";

/** Largest video a creator can upload (matches the API). */
export const MAX_VIDEO_BYTES = 10 * 1024 ** 3; // 10 GB
/** Files above this go straight to storage in parts instead of through the API. */
const DIRECT_LIMIT = 100 * 1024 ** 2;
const PART_CONCURRENCY = 4;
const PART_RETRIES = 3;

export type UploadFields = Partial<
  Record<"replaceVideoId" | "title" | "description" | "genre" | "tags" | "type" | "rating" | "isPremium" | "hold", string>
>;

interface StartResponse {
  key: string;
  uploadId: string;
  partSize: number;
  parts: { partNumber: number; url: string }[];
}

function putPart(url: string, blob: Blob, onProgress: (loaded: number) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.upload.onprogress = (e) => onProgress(e.loaded);
    xhr.onload = () => {
      const etag = xhr.getResponseHeader("ETag");
      if (xhr.status >= 200 && xhr.status < 300 && etag) resolve(etag);
      else reject(new Error(etag ? `Part upload failed (${xhr.status})` : "Storage didn't return the part's ETag"));
    };
    xhr.onerror = () => reject(new Error("Network error"));
    xhr.send(blob);
  });
}

/**
 * Upload one video file, up to 10 GB. Small files post to the API; big files
 * go from the browser straight to storage in parts (each retried), then the
 * API joins them. Resolves with the API's { videoId, status }.
 */
export async function uploadVideo(
  file: File,
  fields: UploadFields,
  onProgress: (percent: number) => void
): Promise<{ videoId: string; status: string }> {
  if (file.size > MAX_VIDEO_BYTES) throw new Error("Videos can be up to 10 GB");

  if (file.size <= DIRECT_LIMIT) {
    const form = new FormData();
    // Fields before the file, so the server sees them.
    for (const [k, v] of Object.entries(fields)) if (v) form.append(k, v);
    form.append("video", file);
    const res = await api.post("/api/uploads/video", form, {
      headers: { "Content-Type": "multipart/form-data" },
      timeout: 0,
      onUploadProgress: (e) => onProgress(Math.round((e.loaded / (e.total ?? 1)) * 100)),
    });
    return res.data.data;
  }

  const start = (
    await api.post("/api/uploads/multipart/start", {
      contentType: file.type || "video/mp4",
      size: file.size,
      replaceVideoId: fields.replaceVideoId,
    })
  ).data.data as StartResponse;

  const loaded = new Array<number>(start.parts.length).fill(0);
  const report = () => onProgress(Math.min(99, Math.round((loaded.reduce((a, b) => a + b, 0) / file.size) * 100)));
  const etags: { ETag: string; PartNumber: number }[] = [];
  let next = 0;

  const worker = async () => {
    while (next < start.parts.length) {
      const i = next++;
      const { partNumber, url } = start.parts[i];
      const blob = file.slice(i * start.partSize, Math.min(file.size, (i + 1) * start.partSize));
      for (let attempt = 1; ; attempt++) {
        try {
          const etag = await putPart(url, blob, (n) => {
            loaded[i] = n;
            report();
          });
          loaded[i] = blob.size;
          etags.push({ ETag: etag, PartNumber: partNumber });
          break;
        } catch (err) {
          loaded[i] = 0;
          if (attempt >= PART_RETRIES) throw err;
          await new Promise((r) => setTimeout(r, 2000 * attempt));
        }
      }
    }
  };

  try {
    await Promise.all(Array.from({ length: Math.min(PART_CONCURRENCY, start.parts.length) }, worker));
  } catch (err) {
    api.post("/api/uploads/multipart/abort", { key: start.key, uploadId: start.uploadId }).catch(() => undefined);
    throw err;
  }

  const done = await api.post(
    "/api/uploads/multipart/complete",
    { key: start.key, uploadId: start.uploadId, parts: etags, filename: file.name, ...fields },
    { timeout: 120_000 }
  );
  onProgress(100);
  return done.data.data;
}
