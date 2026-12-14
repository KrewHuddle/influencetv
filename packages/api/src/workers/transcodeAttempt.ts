/**
 * Per-attempt bookkeeping for the transcode worker, kept apart from the
 * worker itself so it can be unit-tested without ffmpeg, S3 or the database.
 *
 * Why it exists: when BullMQ loses a job's lock (seen in production on
 * 2026-12-14 under CPU starvation) the stalled checker hands the job to a new
 * attempt while the old one may still be running in this very process, with
 * its ffmpeg writing into the same `/tmp/apex-transcoding/<videoId>` folder.
 * An attempt therefore:
 *
 *  - starts from an empty work folder, whatever an earlier attempt or a
 *    crashed process left there;
 *  - kills the children of an older attempt for the same video still alive in
 *    this process, so two ffmpegs never write the same files;
 *  - only removes the work folder at the end if it is still the newest
 *    attempt, so a late finisher cannot delete a newer attempt's files.
 */
import type { ChildProcess } from "child_process";
import { mkdir, rm } from "fs/promises";
import { join } from "path";

export const WORK_ROOT = process.env.TRANSCODE_WORK_DIR || "/tmp/apex-transcoding";

export interface Attempt {
  videoId: string;
  /** Unique per attempt; the folder is only removed by the attempt that owns it. */
  token: symbol;
  dir: string;
  children: Set<ChildProcess>;
}

const active = new Map<string, Attempt>();

/** Work folder of a video, under WORK_ROOT (overridable for tests). */
export function workDirFor(videoId: string, root: string = WORK_ROOT): string {
  return join(root, videoId);
}

/**
 * Begin an attempt: supersede any attempt for the same video still running in
 * this process (its children are killed), then hand back an empty work folder.
 */
export async function beginAttempt(videoId: string, root: string = WORK_ROOT): Promise<Attempt> {
  const previous = active.get(videoId);
  if (previous) {
    for (const child of previous.children) {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    }
    previous.children.clear();
  }
  const dir = workDirFor(videoId, root);
  const attempt: Attempt = { videoId, token: Symbol(videoId), dir, children: new Set() };
  active.set(videoId, attempt);
  // A retry must not trip over files of the previous try: wipe, then recreate.
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  return attempt;
}

/** Register a child so a superseding attempt can stop it. */
export function trackChild(attempt: Attempt, child: ChildProcess): void {
  attempt.children.add(child);
  child.once("close", () => attempt.children.delete(child));
}

/** True while no newer attempt for the same video has begun in this process. */
export function isCurrent(attempt: Attempt): boolean {
  return active.get(attempt.videoId)?.token === attempt.token;
}

/**
 * End an attempt. The work folder is removed only by the attempt that still
 * owns it; a superseded attempt leaves the newer attempt's files alone.
 * Returns whether the folder was removed.
 */
export async function endAttempt(attempt: Attempt): Promise<boolean> {
  if (!isCurrent(attempt)) return false;
  active.delete(attempt.videoId);
  await rm(attempt.dir, { recursive: true, force: true }).catch(() => undefined);
  return true;
}

/** Test hook: forget every attempt (does not kill anything). */
export function resetAttemptsForTests(): void {
  active.clear();
}
