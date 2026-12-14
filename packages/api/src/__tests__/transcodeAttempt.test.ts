import { spawn } from "child_process";
import { mkdtemp, mkdir, readdir, rm, stat, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { childNiceLevel, niced, TRANSCODE_NICE } from "../utils/nice";
import { beginAttempt, endAttempt, isCurrent, resetAttemptsForTests, trackChild, workDirFor } from "../workers/transcodeAttempt";

describe("nice on the child, not the worker", () => {
  it("wraps the command on Linux", () => {
    expect(niced("ffmpeg", ["-i", "a.mp4"], TRANSCODE_NICE, {}, "linux")).toEqual({
      cmd: "nice",
      args: ["-n", "19", "ffmpeg", "-i", "a.mp4"],
    });
  });
  it("leaves the command alone on macOS and other dev platforms", () => {
    expect(niced("ffmpeg", ["-i", "a.mp4"], 19, {}, "darwin")).toEqual({ cmd: "ffmpeg", args: ["-i", "a.mp4"] });
    expect(niced("ffmpeg", [], 19, {}, "win32")).toEqual({ cmd: "ffmpeg", args: [] });
  });
  it("APEX_CHILD_NICE overrides the level anywhere, and 0 turns it off", () => {
    expect(childNiceLevel(19, { APEX_CHILD_NICE: "5" }, "darwin")).toBe(5);
    expect(niced("ffmpeg", ["x"], 19, { APEX_CHILD_NICE: "0" }, "linux")).toEqual({ cmd: "ffmpeg", args: ["x"] });
    expect(childNiceLevel(19, { APEX_CHILD_NICE: "40" }, "linux")).toBe(19);
    expect(childNiceLevel(10, { APEX_CHILD_NICE: "nope" }, "linux")).toBe(10);
    expect(childNiceLevel(10, { APEX_CHILD_NICE: "" }, "darwin")).toBe(0);
  });
});

describe("transcode attempts survive a retry", () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "apex-transcode-test-"));
    resetAttemptsForTests();
  });
  afterEach(async () => {
    resetAttemptsForTests();
    await rm(root, { recursive: true, force: true });
  });

  const exists = (p: string) => stat(p).then(() => true, () => false);

  it("starts from an empty work folder whatever the last try left behind", async () => {
    const dir = workDirFor("vid-1", root);
    await mkdir(join(dir, "1080p"), { recursive: true });
    await writeFile(join(dir, "original.mp4"), "stale");
    await writeFile(join(dir, "1080p", "seg_000.ts"), "stale");

    const attempt = await beginAttempt("vid-1", root);
    expect(attempt.dir).toBe(dir);
    expect(await readdir(dir)).toEqual([]);
    expect(isCurrent(attempt)).toBe(true);
  });

  it("works when the folder does not exist yet", async () => {
    const attempt = await beginAttempt("vid-2", root);
    expect(await exists(attempt.dir)).toBe(true);
    expect(await endAttempt(attempt)).toBe(true);
    expect(await exists(attempt.dir)).toBe(false);
  });

  it("a superseded attempt does not delete the newer attempt's folder", async () => {
    const first = await beginAttempt("vid-3", root);
    const second = await beginAttempt("vid-3", root);
    await writeFile(join(second.dir, "mezzanine.mp4"), "in progress");

    expect(isCurrent(first)).toBe(false);
    expect(isCurrent(second)).toBe(true);
    expect(await endAttempt(first)).toBe(false);
    expect(await exists(join(second.dir, "mezzanine.mp4"))).toBe(true);

    expect(await endAttempt(second)).toBe(true);
    expect(await exists(second.dir)).toBe(false);
  });

  it("kills the children of an older attempt for the same video", async () => {
    const first = await beginAttempt("vid-4", root);
    const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"]);
    trackChild(first, child);
    const closed = new Promise<NodeJS.Signals | null>((resolve) => child.once("close", (_code, signal) => resolve(signal)));

    await beginAttempt("vid-4", root);
    expect(await closed).toBe("SIGKILL");
    expect(first.children.size).toBe(0);
  });

  it("forgets a child that finished on its own", async () => {
    const attempt = await beginAttempt("vid-5", root);
    const child = spawn(process.execPath, ["-e", "process.exit(0)"]);
    trackChild(attempt, child);
    await new Promise((resolve) => child.once("close", resolve));
    expect(attempt.children.size).toBe(0);
    await endAttempt(attempt);
  });
});
