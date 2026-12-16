import { readFile } from "fs/promises";
import jwt from "jsonwebtoken";
import { env } from "../config/env";
import { AppError, badRequest } from "../middleware/errorHandler";
import { SafeFetchError, safeRequest, type SafeResponse } from "./factory/safeFetch";

// Reading videos out of Google Drive.
//
// Two ways in:
//  - GOOGLE_DRIVE_KEY_FILE names a Google service account's JSON key on this
//    server. Folders shared with that account's email can be listed and their
//    files imported while staying private. This is the one to use.
//  - Without it, only single files shared as "Anyone with the link" work.

const API = "https://www.googleapis.com/drive/v3/files";
const PUBLIC_HOSTS = ["drive.usercontent.google.com", "drive.google.com", "*.googleusercontent.com"];
const VIDEO_EXT = /\.(mp4|m4v|mov|avi|mkv)$/i;
const ID = /^[A-Za-z0-9_-]{15,128}$/;

export interface DriveFile { id: string; name: string; size: number }

/** The file or folder id in a Drive link, or a bare id. */
export function driveId(raw: string): { id: string; folder: boolean } {
  const s = raw.trim();
  if (ID.test(s)) return { id: s, folder: false };
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw badRequest("That isn't a Google Drive link", "BAD_DRIVE_LINK");
  }
  if (u.protocol !== "https:" || u.hostname !== "drive.google.com") throw badRequest("That isn't a Google Drive link", "BAD_DRIVE_LINK");
  const folder = /\/folders\/([^/]+)/.exec(u.pathname)?.[1];
  const id = folder ?? /\/file\/d\/([^/]+)/.exec(u.pathname)?.[1] ?? u.searchParams.get("id") ?? "";
  if (!ID.test(id)) throw badRequest("That Google Drive link has no file in it", "BAD_DRIVE_LINK");
  return { id, folder: Boolean(folder) };
}

// ── the service account ──
interface Account { client_email: string; private_key: string }
let account: Promise<Account> | null = null;
let token: { value: string; until: number } | null = null;

export const driveConnected = (): boolean => Boolean(env.GOOGLE_DRIVE_KEY_FILE);

function loadAccount(): Promise<Account> {
  account ??= readFile(env.GOOGLE_DRIVE_KEY_FILE!, "utf8")
    .then((t) => JSON.parse(t) as Account)
    .catch(() => {
      account = null;
      throw new AppError(500, "The Google Drive key file on the server couldn't be read", "DRIVE_KEY");
    });
  return account;
}

async function accessToken(): Promise<string> {
  if (token && token.until > Date.now()) return token.value;
  const a = await loadAccount();
  const now = Math.floor(Date.now() / 1000);
  const assertion = jwt.sign(
    { iss: a.client_email, scope: "https://www.googleapis.com/auth/drive.readonly", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 },
    a.private_key,
    { algorithm: "RS256" }
  );
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
    signal: AbortSignal.timeout(15_000),
  });
  const j = (await r.json().catch(() => null)) as { access_token?: string; expires_in?: number } | null;
  if (!r.ok || !j?.access_token) throw new AppError(502, "Google refused the server's Drive key", "DRIVE_KEY");
  token = { value: j.access_token, until: Date.now() + ((j.expires_in ?? 3600) - 120) * 1000 };
  return token.value;
}

async function api<T>(path: string): Promise<T> {
  const r = await fetch(`${API}${path}`, { headers: { authorization: `Bearer ${await accessToken()}` }, signal: AbortSignal.timeout(20_000) });
  if (r.status === 404 || r.status === 403) {
    throw badRequest(`Drive won't show that to the server. Share it with ${(await loadAccount()).client_email} as a Viewer.`, "DRIVE_NOT_SHARED");
  }
  if (!r.ok) throw new AppError(502, "Google Drive didn't answer. Try again in a minute.", "DRIVE_DOWN");
  return (await r.json()) as T;
}

interface ApiFile { id: string; name: string; mimeType: string; size?: string; modifiedTime?: string }
const isVideo = (name: string, mime: string) => mime.startsWith("video/") || VIDEO_EXT.test(name);

/** Videos and subfolders in a folder, newest first (one level, up to 200). */
export async function listDriveFolder(folderId: string) {
  if (!driveConnected()) throw badRequest("Listing folders needs the server connected to Google Drive (GOOGLE_DRIVE_KEY_FILE). Import single files by link instead.", "DRIVE_OFF");
  const q = new URLSearchParams({
    q: `'${folderId}' in parents and trashed = false`,
    fields: "files(id,name,mimeType,size,modifiedTime)",
    orderBy: "modifiedTime desc",
    pageSize: "200",
    supportsAllDrives: "true",
    includeItemsFromAllDrives: "true",
  });
  // An unshared folder lists as empty, so ask for the folder itself first.
  const folder = await api<ApiFile>(`/${folderId}?fields=id,name,mimeType&supportsAllDrives=true`);
  const { files } = await api<{ files: ApiFile[] }>(`?${q}`);
  return {
    folder: folder.name,
    folders: files.filter((f) => f.mimeType === "application/vnd.google-apps.folder").map((f) => ({ id: f.id, name: f.name })),
    videos: files
      .filter((f) => f.size && isVideo(f.name, f.mimeType))
      .map((f) => ({ id: f.id, name: f.name, size: Number(f.size), modifiedAt: f.modifiedTime ?? null })),
  };
}

type Open = (url: string, headers: Record<string, string>, hosts: string[]) => Promise<SafeResponse>;
const openUrl: Open = (url, headers, allowedHosts) => safeRequest({ url, headers, allowedHosts, timeoutMs: 60_000 });

async function openRange(id: string, range: string, open: Open): Promise<SafeResponse> {
  if (driveConnected()) {
    return open(`${API}/${id}?alt=media&supportsAllDrives=true`, { Range: range, Authorization: `Bearer ${await accessToken()}` }, ["www.googleapis.com"]);
  }
  return open(`https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t`, { Range: range }, PUBLIC_HOSTS);
}

/** Name and size of a video in Drive, or a plain reason it can't be read. */
export async function driveFile(id: string, open: Open = openUrl): Promise<DriveFile> {
  if (driveConnected()) {
    const f = await api<ApiFile>(`/${id}?fields=id,name,mimeType,size&supportsAllDrives=true`);
    if (!f.size || !isVideo(f.name, f.mimeType)) throw badRequest(`"${f.name}" isn't a video (mp4, mov, avi or mkv)`, "NOT_VIDEO");
    return { id, name: f.name, size: Number(f.size) };
  }
  const notShared = () => badRequest('Drive won\'t hand that file over. Set its sharing to "Anyone with the link", then try again.', "DRIVE_NOT_SHARED");
  const r = await openRange(id, "bytes=0-0", open).catch((e) => {
    // A private file sends the server to Google's sign-in page, which isn't a host it may visit.
    if (e instanceof SafeFetchError && e.code === "HOST_NOT_ALLOWED") throw notShared();
    throw new AppError(502, "Google Drive didn't answer. Try again in a minute.", "DRIVE_DOWN");
  });
  r.stream.destroy();
  const type = String(r.headers["content-type"] ?? "");
  // Drive answers with a web page when the file is private, gone, or over its daily download limit.
  if (r.status === 404 || r.status === 403 || r.status === 401 || type.startsWith("text/html")) {
    throw notShared();
  }
  const size = Number(/\/(\d+)$/.exec(String(r.headers["content-range"] ?? ""))?.[1]);
  if (r.status !== 206 || !size) throw new AppError(502, "Google Drive didn't say how big that file is. Try again in a minute.", "DRIVE_DOWN");
  const disp = String(r.headers["content-disposition"] ?? "");
  const star = /filename\*=UTF-8''([^;]+)/i.exec(disp)?.[1];
  let name = /filename="([^"]+)"/i.exec(disp)?.[1] ?? "video.mp4";
  if (star) {
    try {
      name = decodeURIComponent(star);
    } catch {
      /* keep the plain name */
    }
  }
  if (!isVideo(name, type)) throw badRequest(`"${name}" isn't a video (mp4, mov, avi or mkv)`, "NOT_VIDEO");
  return { id, name, size };
}

/** One piece of the file, bytes `from`..`to` inclusive. Throws unless every byte arrives. */
export async function driveBytes(id: string, from: number, to: number, open: Open = openUrl): Promise<Buffer> {
  const want = to - from + 1;
  const r = await openRange(id, `bytes=${from}-${to}`, open);
  if (r.status !== 206) {
    r.stream.destroy();
    throw new Error(`Drive answered ${r.status} for part of the file`);
  }
  const chunks: Buffer[] = [];
  let got = 0;
  for await (const c of r.stream) {
    got += (c as Buffer).length;
    if (got > want) {
      r.stream.destroy();
      throw new Error("Drive sent more than was asked for");
    }
    chunks.push(c as Buffer);
  }
  if (got !== want) throw new Error(`Drive stopped early (${got} of ${want} bytes)`);
  return Buffer.concat(chunks, got);
}
