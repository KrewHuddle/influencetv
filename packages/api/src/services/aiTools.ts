/**
 * The tools an AI can use to schedule and run the network. One list, used by
 * both the MCP endpoint (outside assistants such as Claude) and the assistant
 * built into the admin.
 *
 * Every tool calls the platform's own API as the signed-in person, so an AI
 * can do exactly what that person can do in the admin or channel portal, with
 * the same checks (channel access, overlap protection, library ownership).
 */
import { env } from "../config/env";
import { query } from "../config/database";
import { signAccessToken } from "../utils/tokens";
import type { AuthUser } from "../types";

export interface AiTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** Changes something (logged to ai_actions). */
  writes?: boolean;
  run: (ctx: ToolContext, args: Record<string, unknown>) => Promise<unknown>;
}

export interface ToolContext {
  user: AuthUser;
  api: (method: string, path: string, body?: unknown) => Promise<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
}

export class ToolError extends Error {}

export function toolContext(user: AuthUser): ToolContext {
  const token = signAccessToken({ id: user.id, role: user.role, plan: user.plan });
  return {
    user,
    api: async (method, path, body) => {
      const res = await fetch(`http://127.0.0.1:${env.PORT}${path}`, {
        method,
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
      });
      const json = (await res.json().catch(() => null)) as { data?: unknown; error?: { message?: string } } | null;
      if (!res.ok) throw new ToolError(json?.error?.message ?? `The platform refused that (${res.status})`);
      return json?.data ?? null;
    },
  };
}

const str = (description: string) => ({ type: "string", description });
const TIME = "ISO 8601 date-time with a UTC offset, e.g. 2026-12-08T19:00:00-05:00";
const CHANNEL = str("Channel slug or id, from list_channels");
const obj = (properties: Record<string, unknown>, required: string[]) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});

const need = (args: Record<string, unknown>, key: string): string => {
  const v = args[key];
  if (v === undefined || v === null || v === "") throw new ToolError(`${key} is required`);
  return String(v);
};
const time = (args: Record<string, unknown>, key: string): Date => {
  const d = new Date(need(args, key));
  if (isNaN(+d)) throw new ToolError(`${key} must be a date-time like 2026-12-08T19:00:00-05:00`);
  return d;
};

interface ChannelRow { id: string; name: string; slug: string; number: number; genre: string | null; status: string }

async function channels(): Promise<ChannelRow[]> {
  const { rows } = await query<ChannelRow>(
    `SELECT id, name, slug, genre, status, (row_number() OVER (ORDER BY created_at))::int AS number
     FROM channels ORDER BY created_at`
  );
  return rows;
}
async function channelOf(args: Record<string, unknown>): Promise<ChannelRow> {
  const ref = need(args, "channel").toLowerCase();
  const all = await channels();
  const hit = all.find((c) => c.id === ref || c.slug.toLowerCase() === ref || c.name.toLowerCase() === ref);
  if (!hit) throw new ToolError(`No channel "${ref}". Channels: ${all.map((c) => c.slug).join(", ")}`);
  return hit;
}

interface Slot { id: string; title: string; start_time: string; end_time: string; is_ad_break: boolean; is_live: boolean; video_id: string | null }
const kind = (s: Slot) => (s.is_ad_break ? "ad_break" : s.is_live ? "live_show" : "program");
const tidy = (s: Slot) => ({ id: s.id, kind: kind(s), title: s.is_ad_break ? "Ad break" : s.title, start: s.start_time, end: s.end_time, videoId: s.video_id ?? undefined });

/** Read a window of any length, a week at a time. */
async function slots(ctx: ToolContext, channelId: string, from: Date, to: Date): Promise<Slot[]> {
  if (+to <= +from) throw new ToolError("to must be after from");
  if (+to - +from > 62 * 86_400_000) throw new ToolError("Ask for at most 62 days at a time");
  const out: Slot[] = [];
  for (let a = +from; a < +to; a += 7 * 86_400_000) {
    const b = Math.min(+to, a + 7 * 86_400_000);
    const d = await ctx.api("GET", `/api/channels/${channelId}/schedule?from=${encodeURIComponent(new Date(a).toISOString())}&to=${encodeURIComponent(new Date(b).toISOString())}`);
    out.push(...(d.items as Slot[]));
  }
  return out;
}

function gaps(items: Slot[], from: Date, to: Date, minMinutes: number) {
  const out: { start: string; end: string; minutes: number }[] = [];
  let cursor = +from;
  const push = (a: number, b: number) => {
    const minutes = Math.round((b - a) / 60_000);
    if (minutes >= minMinutes) out.push({ start: new Date(a).toISOString(), end: new Date(b).toISOString(), minutes });
  };
  for (const s of [...items].sort((x, y) => +new Date(x.start_time) - +new Date(y.start_time))) {
    const a = +new Date(s.start_time);
    const b = +new Date(s.end_time);
    if (a > cursor) push(cursor, Math.min(a, +to));
    cursor = Math.max(cursor, b);
  }
  if (cursor < +to) push(cursor, +to);
  return out;
}

export const AI_TOOLS: AiTool[] = [
  {
    name: "list_channels",
    description: "List the network's channels: name, slug, channel number, genre, and whether each is on air.",
    inputSchema: obj({}, []),
    run: async () => ({ channels: await channels() }),
  },
  {
    name: "platform_status",
    description:
      "One look at the whole network right now: for each channel, what is on air, what is next, how many hours are scheduled in the next 24 hours, and the empty stretches (which air the holding screen). Start here when asked how things are running.",
    inputSchema: obj({}, []),
    run: async (ctx) => {
      const now = new Date();
      const day = new Date(+now + 86_400_000);
      const out = [];
      for (const c of await channels()) {
        const items = await slots(ctx, c.id, new Date(+now - 6 * 3_600_000), day);
        const live = items.find((s) => +new Date(s.start_time) <= +now && +new Date(s.end_time) > +now);
        const upcoming = items.filter((s) => +new Date(s.start_time) > +now);
        const ahead = items.filter((s) => +new Date(s.end_time) > +now);
        const g = gaps(ahead, now, day, 5);
        out.push({
          channel: c.slug,
          name: c.name,
          number: c.number,
          status: c.status,
          onAir: live ? tidy(live) : "holding screen (nothing scheduled now)",
          next: upcoming[0] ? tidy(upcoming[0]) : null,
          scheduledHoursNext24h: Math.round((24 * 60 - g.reduce((n, x) => n + x.minutes, 0)) / 6) / 10,
          gapsNext24h: g,
        });
      }
      return { asOf: now.toISOString(), channels: out };
    },
  },
  {
    name: "get_schedule",
    description: "A channel's schedule between two times (up to 62 days): programs, live shows and ad breaks, in order.",
    inputSchema: obj({ channel: CHANNEL, from: str(TIME), to: str(TIME) }, ["channel", "from", "to"]),
    run: async (ctx, a) => {
      const c = await channelOf(a);
      return { channel: c.slug, slots: (await slots(ctx, c.id, time(a, "from"), time(a, "to"))).map(tidy) };
    },
  },
  {
    name: "find_gaps",
    description: "Empty stretches in a channel's schedule between two times. Empty time airs the holding screen, so these are what to fill.",
    inputSchema: obj(
      { channel: CHANNEL, from: str(TIME), to: str(TIME), minMinutes: { type: "number", description: "Ignore gaps shorter than this. Default 5." } },
      ["channel", "from", "to"]
    ),
    run: async (ctx, a) => {
      const c = await channelOf(a);
      const from = time(a, "from");
      const to = time(a, "to");
      return { channel: c.slug, gaps: gaps(await slots(ctx, c.id, from, to), from, to, Number(a.minMinutes ?? 5)) };
    },
  },
  {
    name: "list_videos",
    description:
      "Ready-to-air videos, newest first, with id, title, length in seconds and channel. Filter by channel and/or search text. Use the ids with schedule_program and auto_fill.",
    inputSchema: obj(
      { channel: { ...CHANNEL, description: "Optional. Only this channel's library." }, search: str("Optional. Words in the title, description or creator."), limit: { type: "number", description: "Up to 50. Default 30." } },
      []
    ),
    run: async (ctx, a) => {
      const qs = new URLSearchParams({ sort: "new", limit: String(Math.min(50, Number(a.limit ?? 30) || 30)) });
      if (a.channel) qs.set("channel", (await channelOf(a)).slug);
      if (a.search) qs.set("q", String(a.search));
      const d = await ctx.api("GET", `/api/browse?${qs}`);
      return {
        videos: (d.items as Record<string, unknown>[]).map((v) => ({
          id: v.id, title: v.title, seconds: v.duration_seconds, genre: v.genre ?? undefined,
          source: v.youtube_video_id ? "youtube" : "upload", vertical: v.is_vertical ?? undefined,
        })),
      };
    },
  },
  {
    name: "now_playing",
    description: "What a channel is airing this moment.",
    inputSchema: obj({ channel: CHANNEL }, ["channel"]),
    run: async (ctx, a) => ctx.api("GET", `/api/channels/${(await channelOf(a)).id}/now-playing`),
  },
  {
    name: "schedule_program",
    description: "Put one video on a channel at a start time. The end time defaults to the video's own length. Fails if the time is already taken.",
    writes: true,
    inputSchema: obj({ channel: CHANNEL, videoId: str("From list_videos"), start: str(TIME), end: str(`Optional. ${TIME}`) }, ["channel", "videoId", "start"]),
    run: async (ctx, a) => {
      const c = await channelOf(a);
      const start = time(a, "start");
      let end = a.end ? time(a, "end") : null;
      if (!end) {
        const v = await query<{ duration_seconds: number | null }>("SELECT duration_seconds FROM videos WHERE id::text = $1", [need(a, "videoId")]);
        if (!v.rows[0]?.duration_seconds) throw new ToolError("That video has no known length, so give an end time");
        end = new Date(+start + v.rows[0].duration_seconds * 1000);
      }
      return ctx.api("POST", `/api/channels/${c.id}/schedule`, { videoId: need(a, "videoId"), startTime: start.toISOString(), endTime: end.toISOString() });
    },
  },
  {
    name: "schedule_ad_break",
    description: "Place an ad break on a channel. The ad engine fills it when it airs.",
    writes: true,
    inputSchema: obj({ channel: CHANNEL, start: str(TIME), seconds: { type: "number", description: "Length: 30 to 300. Default 60." } }, ["channel", "start"]),
    run: async (ctx, a) => {
      const c = await channelOf(a);
      const start = time(a, "start");
      const seconds = Math.min(300, Math.max(30, Number(a.seconds ?? 60) || 60));
      return ctx.api("POST", `/api/channels/${c.id}/schedule`, { isAdBreak: true, startTime: start.toISOString(), endTime: new Date(+start + seconds * 1000).toISOString() });
    },
  },
  {
    name: "schedule_live_show",
    description: "Reserve a live slot on a channel. At the start time the channel switches to the channel's live feed, and returns to the schedule when the slot ends.",
    writes: true,
    inputSchema: obj({ channel: CHANNEL, title: str("Show title"), start: str(TIME), minutes: { type: "number", description: "Length in minutes, 5 to 480." } }, ["channel", "title", "start", "minutes"]),
    run: async (ctx, a) => {
      const c = await channelOf(a);
      const start = time(a, "start");
      const minutes = Math.min(480, Math.max(5, Number(a.minutes) || 60));
      return ctx.api("POST", `/api/channels/${c.id}/schedule`, { isLive: true, title: need(a, "title"), startTime: start.toISOString(), endTime: new Date(+start + minutes * 60_000).toISOString() });
    },
  },
  {
    name: "auto_fill",
    description:
      "Fill a time window on a channel with a list of videos, back to back, working around anything already scheduled. Can loop the list to fill the window, shuffle it, and drop in an ad break at a regular interval. The fastest way to stock a day.",
    writes: true,
    inputSchema: obj(
      {
        channel: CHANNEL,
        videoIds: { type: "array", items: { type: "string" }, description: "From list_videos, in play order" },
        start: str(TIME),
        end: str(TIME),
        loop: { type: "boolean", description: "Repeat the list until the window is full. Default true." },
        shuffle: { type: "boolean", description: "Default false." },
        adBreakEveryMinutes: { type: "number", description: "0 for none, else 15, 30 or 60. Default 0." },
      },
      ["channel", "videoIds", "start", "end"]
    ),
    run: async (ctx, a) => {
      const c = await channelOf(a);
      if (!Array.isArray(a.videoIds) || a.videoIds.length === 0) throw new ToolError("videoIds must list at least one video");
      return ctx.api("POST", `/api/channels/${c.id}/schedule/auto-fill`, {
        videoIds: a.videoIds,
        startTime: time(a, "start").toISOString(),
        endTime: time(a, "end").toISOString(),
        loop: a.loop ?? true,
        shuffle: a.shuffle ?? false,
        adBreakEveryMinutes: Number(a.adBreakEveryMinutes ?? 0) || 0,
      });
    },
  },
  {
    name: "repeat_slot",
    description:
      "Repeat an existing slot (program, ad break or live show) at each of the given start times, e.g. the same hour on the next four weekdays. Times already taken are skipped and counted.",
    writes: true,
    inputSchema: obj({ slotId: str("Slot id from get_schedule"), starts: { type: "array", items: { type: "string" }, description: `1 to 200 future start times. Each: ${TIME}` } }, ["slotId", "starts"]),
    run: async (ctx, a) => {
      if (!Array.isArray(a.starts)) throw new ToolError("starts must be a list of date-times");
      return ctx.api("POST", `/api/schedule/${need(a, "slotId")}/repeat`, { starts: a.starts.map((s) => new Date(String(s)).toISOString()) });
    },
  },
  {
    name: "copy_day",
    description: "Copy one day's whole lineup on a channel onto other days. Give each day as its local midnight. Times already taken are skipped.",
    writes: true,
    inputSchema: obj({ channel: CHANNEL, fromDay: str(`Midnight starting the day to copy. ${TIME}`), toDays: { type: "array", items: { type: "string" }, description: "Midnights starting each target day, up to 31" } }, ["channel", "fromDay", "toDays"]),
    run: async (ctx, a) => {
      const c = await channelOf(a);
      if (!Array.isArray(a.toDays)) throw new ToolError("toDays must be a list of date-times");
      return ctx.api("POST", `/api/channels/${c.id}/schedule/copy-day`, { from: time(a, "fromDay").toISOString(), targets: a.toDays.map((d) => new Date(String(d)).toISOString()) });
    },
  },
  {
    name: "remove_slot",
    description: "Remove one slot that has not started yet. Slots already on air or aired cannot be removed.",
    writes: true,
    inputSchema: obj({ slotId: str("Slot id from get_schedule") }, ["slotId"]),
    run: async (ctx, a) => ctx.api("DELETE", `/api/schedule/${need(a, "slotId")}`),
  },
  {
    name: "take_break_now",
    description: "Cut the live show that is on air on a channel to an ad break right now, then return to the show. Only works while a live show is airing.",
    writes: true,
    inputSchema: obj({ channel: CHANNEL, seconds: { type: "number", enum: [30, 60, 90, 120, 180] } }, ["channel", "seconds"]),
    run: async (ctx, a) => ctx.api("POST", `/api/channels/${(await channelOf(a)).id}/break-now`, { seconds: Number(a.seconds) }),
  },
];

/** Run one tool by name, logging anything that changes the schedule. */
export async function runAiTool(
  user: AuthUser,
  source: "mcp" | "assistant",
  name: string,
  args: Record<string, unknown>
): Promise<{ ok: boolean; result: unknown }> {
  const tool = AI_TOOLS.find((t) => t.name === name);
  if (!tool) return { ok: false, result: { error: `Unknown tool: ${name}` } };
  let ok = true;
  let result: unknown;
  try {
    result = await tool.run(toolContext(user), args ?? {});
  } catch (err) {
    ok = false;
    result = { error: err instanceof ToolError ? err.message : "Something went wrong running that. Try again." };
    if (!(err instanceof ToolError)) console.error("[aiTools]", name, err);
  }
  if (tool.writes) {
    await query("INSERT INTO ai_actions (user_id, source, tool, input, ok, summary) VALUES ($1,$2,$3,$4,$5,$6)", [
      user.id, source, name, JSON.stringify(args ?? {}), ok, JSON.stringify(result).slice(0, 500),
    ]).catch(() => undefined);
  }
  return { ok, result };
}
