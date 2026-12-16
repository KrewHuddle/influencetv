// Reading videos from Google Drive (services/googleDrive.ts), against a fake
// Drive: which links are taken, and what a private or short answer turns into.
process.env.DATABASE_URL ??= "postgresql://apex:apex@127.0.0.1:5433/apex_dev";
process.env.REDIS_URL ??= "redis://127.0.0.1:6380";
process.env.JWT_ACCESS_SECRET ??= "test_access_secret_0123456789";
process.env.JWT_REFRESH_SECRET ??= "test_refresh_secret_0123456789";
delete process.env.GOOGLE_DRIVE_KEY_FILE;

import type { IncomingMessage } from "http";
import { Readable } from "stream";
import { SafeFetchError } from "../services/factory/safeFetch";
import { driveBytes, driveFile, driveId } from "../services/googleDrive";

const ID = "1AbCdEfGhIjKlMnOpQrStUvWx";
const answer = (status: number, headers: Record<string, string>, body: Buffer[] = []) => async () => ({
  status, headers, finalUrl: "", stream: Readable.from(body) as unknown as IncomingMessage,
});

describe("driveId", () => {
  it.each([
    [`https://drive.google.com/file/d/${ID}/view?usp=sharing`, false],
    [`https://drive.google.com/open?id=${ID}`, false],
    [ID, false],
    [`https://drive.google.com/drive/folders/${ID}?usp=drive_link`, true],
    [`https://drive.google.com/drive/u/0/folders/${ID}`, true],
  ])("takes %s", (link, folder) => expect(driveId(link)).toEqual({ id: ID, folder }));

  it.each(["http://drive.google.com/file/d/" + ID, "https://evil.test/file/d/" + ID, "https://drive.google.com.evil.test/open?id=" + ID, "https://drive.google.com/drive/my-drive", "hello"])(
    "refuses %s", (link) => expect(() => driveId(link)).toThrow()
  );
});

describe("driveFile", () => {
  it("reads the name and size from a shared file", async () => {
    const f = await driveFile(ID, answer(206, { "content-type": "video/mp4", "content-range": "bytes 0-0/5000", "content-disposition": "attachment; filename=\"x.mp4\"; filename*=UTF-8''Caf%C3%A9%201.mp4" }));
    expect(f).toEqual({ id: ID, name: "Café 1.mp4", size: 5000 });
  });
  it("a sign-in page means it isn't shared", async () => {
    await expect(driveFile(ID, answer(200, { "content-type": "text/html; charset=utf-8" }))).rejects.toMatchObject({ code: "DRIVE_NOT_SHARED" });
  });
  it("so does being sent to Google's sign-in host", async () => {
    const open = async () => { throw new SafeFetchError("Host accounts.google.com is not on this source's allowlist", "HOST_NOT_ALLOWED"); };
    await expect(driveFile(ID, open)).rejects.toMatchObject({ code: "DRIVE_NOT_SHARED" });
  });
  it("only videos", async () => {
    await expect(driveFile(ID, answer(206, { "content-type": "application/pdf", "content-range": "bytes 0-0/9", "content-disposition": 'attachment; filename="a.pdf"' }))).rejects.toMatchObject({ code: "NOT_VIDEO" });
  });
});

describe("driveBytes", () => {
  it("returns exactly the piece asked for", async () => {
    expect((await driveBytes(ID, 0, 3, answer(206, {}, [Buffer.from("ab"), Buffer.from("cd")]))).toString()).toBe("abcd");
  });
  it.each([["short", "ab"], ["long", "abcdef"]])("refuses a %s answer", async (_n, body) => {
    await expect(driveBytes(ID, 0, 3, answer(206, {}, [Buffer.from(body)]))).rejects.toThrow();
  });
  it("refuses the whole file when a piece was asked for", async () => {
    await expect(driveBytes(ID, 0, 3, answer(200, {}, [Buffer.from("abcd")]))).rejects.toThrow("200");
  });
});
