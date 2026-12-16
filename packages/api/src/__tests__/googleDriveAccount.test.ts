// Importing from private Drive folders with a service account
// (services/googleDrive.ts), against a fake Google.
process.env.DATABASE_URL ??= "postgresql://apex:apex@127.0.0.1:5433/apex_dev";
process.env.REDIS_URL ??= "redis://127.0.0.1:6380";
process.env.JWT_ACCESS_SECRET ??= "test_access_secret_0123456789";
process.env.JWT_REFRESH_SECRET ??= "test_refresh_secret_0123456789";

import { generateKeyPairSync } from "crypto";
import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import jwt from "jsonwebtoken";

const pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
const file = join(mkdtempSync(join(tmpdir(), "drive-")), "key.json");
const email = "importer@project.iam.gserviceaccount.com";
writeFileSync(file, JSON.stringify({ client_email: email, private_key: pair.privateKey.export({ type: "pkcs8", format: "pem" }) }));
process.env.GOOGLE_DRIVE_KEY_FILE = file;

import { driveBytes, driveFile, listDriveFolder } from "../services/googleDrive";

const ID = "1AbCdEfGhIjKlMnOpQrStUvWx";
let tokens = 0;
const realFetch = globalThis.fetch;
beforeAll(() => {
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    const u = new URL(input);
    if (u.hostname === "oauth2.googleapis.com") {
      tokens++;
      const claims = jwt.verify((init!.body as URLSearchParams).get("assertion")!, pair.publicKey.export({ type: "spki", format: "pem" }), { algorithms: ["RS256"] }) as { iss: string; scope: string };
      expect(claims).toMatchObject({ iss: email, scope: "https://www.googleapis.com/auth/drive.readonly" });
      return Response.json({ access_token: "tok", expires_in: 3600 });
    }
    expect((init!.headers as Record<string, string>).authorization).toBe("Bearer tok");
    if (u.pathname.endsWith("/files")) {
      return Response.json({ files: [
        { id: "v1", name: "Ep 1.mov", mimeType: "video/quicktime", size: "10" },
        { id: "d1", name: "Notes", mimeType: "application/vnd.google-apps.document" },
        { id: "f1", name: "Season 2", mimeType: "application/vnd.google-apps.folder" },
      ] });
    }
    if (u.pathname.endsWith(ID)) return Response.json({ id: ID, name: "Season 1.mp4", mimeType: "video/mp4", size: "5000" });
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
});
afterAll(() => { globalThis.fetch = realFetch; });

it("lists a folder's videos and subfolders, and signs in once", async () => {
  const out = await listDriveFolder(ID);
  expect(out.videos.map((v) => v.name)).toEqual(["Ep 1.mov"]);
  expect(out.folders).toEqual([{ id: "f1", name: "Season 2" }]);
  expect(await driveFile(ID)).toEqual({ id: ID, name: "Season 1.mp4", size: 5000 });
  expect(tokens).toBe(1);
});

it("says who to share with when Drive refuses", async () => {
  await expect(driveFile("1ZZZZZZZZZZZZZZZZZZZZ")).rejects.toThrow(email);
});

it("sends the sign-in only to Google's API", async () => {
  const seen: { url: string; hosts: string[]; auth?: string }[] = [];
  await driveBytes(ID, 0, 0, async (url, headers, hosts) => {
    seen.push({ url, hosts, auth: headers.Authorization });
    return { status: 500, headers: {}, finalUrl: url, stream: { destroy() {} } as never };
  }).catch(() => undefined);
  expect(seen).toEqual([{ url: expect.stringContaining("https://www.googleapis.com/"), hosts: ["www.googleapis.com"], auth: "Bearer tok" }]);
});
