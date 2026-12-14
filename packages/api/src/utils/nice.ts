/**
 * Lower the CPU priority of a child process, not of the Node process that
 * spawns it.
 *
 * Running a whole BullMQ worker under `nice -n 19` starves its lock-renewal
 * timer on a loaded host (production, 2026-12-14: load average 19 on 4 vCPUs,
 * `Missing lock for job <videoId>. moveToCompleted`, transcodes restarting from
 * scratch). Only ffmpeg should yield CPU to the playout encoder, so the
 * priority is applied to the spawned command instead.
 *
 * `nice` execs the command in place, so `pgrep -x ffmpeg` and the deploy
 * script's "is a video being processed" check still see `ffmpeg`.
 */
/** Upload transcodes: lowest priority, the playout encoder comes first. */
export const TRANSCODE_NICE = 19;
/** Media Factory analysis and renders: below normal, above transcodes. */
export const FACTORY_NICE = 10;

export interface Command {
  cmd: string;
  args: string[];
}

/**
 * `nice` level for spawned encoders. `APEX_CHILD_NICE` overrides the level
 * the caller asked for on every platform (`0` turns it off); without it the
 * priority is only lowered on Linux, so macOS/dev runs the command as is.
 */
export function childNiceLevel(requested: number, env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): number {
  const override = env.APEX_CHILD_NICE;
  if (override !== undefined && override !== "") {
    const n = Number(override);
    if (Number.isFinite(n)) return Math.max(0, Math.min(19, Math.trunc(n)));
  }
  return platform === "linux" ? Math.max(0, Math.min(19, Math.trunc(requested))) : 0;
}

/** `cmd args` wrapped in `nice -n <level>` where that applies, else unchanged. */
export function niced(cmd: string, args: string[], requested: number, env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): Command {
  const level = childNiceLevel(requested, env, platform);
  if (level <= 0) return { cmd, args };
  return { cmd: "nice", args: ["-n", String(level), cmd, ...args] };
}
