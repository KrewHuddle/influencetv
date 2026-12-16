// What every assistant tool is made of. The tools themselves: aiTools.ts
// (scheduling), aiToolsContent.ts (videos and shows), aiToolsAds.ts (ad sales).
import { env } from "../config/env";
import { query } from "../config/database";
import { signAccessToken } from "../utils/tokens";
import type { AuthUser } from "../types";
import type { KeyArea } from "./accessKeys";

export interface AiTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** Changes something (logged to ai_actions). */
  writes?: boolean;
  /** Hard to take back: apps that ask before acting should ask here. */
  destructive?: boolean;
  run: (ctx: ToolContext, args: Record<string, unknown>) => Promise<unknown>;
}

/** The area an access key must have to use a tool. */
export type AreaTool = AiTool & { area: KeyArea };
export const inArea = (area: KeyArea, tools: AiTool[]): AreaTool[] => tools.map((t) => ({ ...t, area }));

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

export const str = (description: string) => ({ type: "string", description });
export const TIME = "ISO 8601 date-time with a UTC offset, e.g. 2026-12-08T19:00:00-05:00";
export const CHANNEL = str("Channel slug or id, from list_channels");
export const obj = (properties: Record<string, unknown>, required: string[]) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});

export const need = (args: Record<string, unknown>, key: string): string => {
  const v = args[key];
  if (v === undefined || v === null || v === "") throw new ToolError(`${key} is required`);
  return String(v);
};
export const time = (args: Record<string, unknown>, key: string): Date => {
  const d = new Date(need(args, key));
  if (isNaN(+d)) throw new ToolError(`${key} must be a date-time like 2026-12-08T19:00:00-05:00`);
  return d;
};

interface ChannelRow { id: string; name: string; slug: string; number: number; genre: string | null; status: string }

export async function channels(): Promise<ChannelRow[]> {
  const { rows } = await query<ChannelRow>(
    `SELECT id, name, slug, genre, status, (row_number() OVER (ORDER BY created_at))::int AS number
     FROM channels ORDER BY created_at`
  );
  return rows;
}
export async function channelOf(args: Record<string, unknown>): Promise<ChannelRow> {
  const ref = need(args, "channel").toLowerCase();
  const all = await channels();
  const hit = all.find((c) => c.id === ref || c.slug.toLowerCase() === ref || c.name.toLowerCase() === ref);
  if (!hit) throw new ToolError(`No channel "${ref}". Channels: ${all.map((c) => c.slug).join(", ")}`);
  return hit;
}
