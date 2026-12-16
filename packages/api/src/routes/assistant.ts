/**
 * The AI assistant built into the admin and channel portal, and the access
 * keys for outside assistants (MCP).
 *
 *   POST   /api/assistant/chat      talk to the assistant
 *   GET    /api/assistant/status    is it switched on; where to connect
 *   GET    /api/assistant/keys      my access keys
 *   POST   /api/assistant/keys      make one (shown once)
 *   DELETE /api/assistant/keys/:id  switch one off
 *   GET    /api/assistant/actions   what the AI changed recently
 */
import { randomBytes } from "node:crypto";
import { Router, type Router as ExpressRouter } from "express";
import { query } from "../config/database";
import { env } from "../config/env";
import { authenticate } from "../middleware/auth";
import { isNetworkStaff, isUuid } from "../middleware/channelAccess";
import { badRequest, forbidden, notFound } from "../middleware/errorHandler";
import { asyncHandler } from "../utils/asyncHandler";
import { ok } from "../utils/response";
import { AI_TOOLS, runAiTool } from "../services/aiTools";
import { KEY_AREAS, type KeyArea } from "../services/accessKeys";
import type { AuthedRequest, AuthUser } from "../types";
import { hashKey } from "./mcp";

const router: ExpressRouter = Router();
router.use(authenticate);

/** Network staff, or anyone on a channel's team. */
async function mayUse(user: AuthUser): Promise<boolean> {
  if (isNetworkStaff(user)) return true;
  const { rows } = await query("SELECT 1 FROM channel_members WHERE user_id = $1 LIMIT 1", [user.id]);
  return rows.length > 0;
}
const gate = asyncHandler(async (req: AuthedRequest, _res, next) => {
  if (!(await mayUse(req.user!))) throw forbidden("The assistant is for network staff and channel teams");
  next();
});
router.use(gate);

const mcpUrl = () => `${env.FRONTEND_URL.replace(/\/+$/, "")}/api/mcp`;

router.get(
  "/status",
  asyncHandler(async (_req, res) => {
    ok(res, { chatEnabled: Boolean(env.ANTHROPIC_API_KEY), mcpUrl: mcpUrl(), tools: AI_TOOLS.map((t) => ({ name: t.name, description: t.description, area: t.area, writes: Boolean(t.writes) })) });
  })
);

// ── access keys ──
router.get(
  "/keys",
  asyncHandler(async (req: AuthedRequest, res) => {
    const { rows } = await query(
      `SELECT id, name, key_hint, areas, created_at, last_used_at FROM ai_access_keys
       WHERE user_id = $1 AND revoked_at IS NULL ORDER BY created_at DESC`,
      [req.user!.id]
    );
    ok(res, { keys: rows });
  })
);
router.post(
  "/keys",
  asyncHandler(async (req: AuthedRequest, res) => {
    const name = String(req.body?.name ?? "").trim().slice(0, 120);
    if (!name) throw badRequest("Give the key a name, such as the app it is for");
    const asked = req.body?.areas === undefined ? ["schedule"] : req.body.areas;
    if (!Array.isArray(asked) || !asked.length || asked.some((a) => !KEY_AREAS.includes(a))) throw badRequest("Pick at least one thing the key can do");
    const areas = [...new Set(asked as KeyArea[])];
    const count = await query("SELECT COUNT(*)::int AS n FROM ai_access_keys WHERE user_id = $1 AND revoked_at IS NULL", [req.user!.id]);
    if (count.rows[0].n >= 10) throw badRequest("You have 10 keys already. Switch one off first.");
    const key = `itv_${randomBytes(32).toString("hex")}`;
    const { rows } = await query(
      "INSERT INTO ai_access_keys (user_id, name, key_hash, key_hint, areas) VALUES ($1,$2,$3,$4,$5) RETURNING id, name, key_hint, areas, created_at",
      [req.user!.id, name, hashKey(key), `itv_…${key.slice(-4)}`, areas]
    );
    // The only time the key itself is returned.
    ok(res, { ...rows[0], key, mcpUrl: mcpUrl(), mcpUrlWithKey: `${mcpUrl()}/k/${key}` }, 201);
  })
);
router.delete(
  "/keys/:id",
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!isUuid(req.params.id)) throw notFound("Key not found");
    const r = await query("UPDATE ai_access_keys SET revoked_at = NOW() WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL", [req.params.id, req.user!.id]);
    if (!r.rowCount) throw notFound("Key not found");
    ok(res, { success: true });
  })
);

router.get(
  "/actions",
  asyncHandler(async (req: AuthedRequest, res) => {
    const staff = isNetworkStaff(req.user!);
    const { rows } = await query(
      `SELECT a.id, a.source, a.tool, a.input, a.ok, a.created_at, u.display_name AS by
       FROM ai_actions a LEFT JOIN users u ON u.id = a.user_id
       WHERE ($1 OR a.user_id = $2) ORDER BY a.created_at DESC LIMIT 50`,
      [staff, req.user!.id]
    );
    ok(res, { actions: rows });
  })
);

// ── chat ──
interface Block { type: string; text?: string; id?: string; name?: string; input?: Record<string, unknown> }
interface Turn { role: "user" | "assistant"; content: string | unknown[] }

const SYSTEM = (who: AuthUser, staff: boolean, timeZone: string) => {
  let nowLocal: string;
  try {
    nowLocal = new Intl.DateTimeFormat("en-US", { timeZone, dateStyle: "full", timeStyle: "long" }).format(new Date());
  } catch {
    timeZone = "UTC";
    nowLocal = new Date().toUTCString();
  }
  return [
    "You are the scheduling assistant for Influence TV Network, a streaming TV network with several always-on channels.",
    `You are helping ${who.email}, who is ${staff ? "network staff and can manage every channel" : "on a channel's team and can manage only their own channel(s)"}.`,
    `Right now it is ${nowLocal} (${timeZone}). Read and write every time in that time zone, and pass times to tools as ISO 8601 with that zone's UTC offset.`,
    "Each channel airs its schedule around the clock. Empty time airs a holding screen, so gaps are what to fix. A schedule holds programs (a video), live shows (a reserved slot for the channel's live feed) and ad breaks.",
    "Use the tools to look before you answer; never guess what is scheduled or what videos exist.",
    "Before removing slots, or making changes that span more than one day, say plainly what you are about to do and wait for a yes. Small single-slot additions the person asked for can go ahead.",
    "After changing anything, say what you did in a sentence or two, with times, and mention anything that was skipped. If a tool reports an error, say what went wrong in plain words.",
    "You can only do what the tools allow: scheduling, reading the library, and checking status. For anything else (ads campaigns, uploads, billing, users), say it is done in the admin and not through you.",
    "Keep replies short and plain. No markdown tables.",
  ].join("\n");
};

router.post(
  "/chat",
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!env.ANTHROPIC_API_KEY) {
      throw badRequest("The assistant is not switched on yet. Add ANTHROPIC_API_KEY to the server settings.", "ASSISTANT_OFF");
    }
    const incoming = (req.body?.messages as { role?: string; content?: string }[]) ?? [];
    const history: Turn[] = incoming
      .filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim())
      .slice(-20)
      .map((m) => ({ role: m.role as Turn["role"], content: String(m.content).slice(0, 4000) }));
    if (!history.length || history[history.length - 1].role !== "user") throw badRequest("Send a message");
    while (history[0].role !== "user") history.shift();

    const user = req.user!;
    const system = SYSTEM(user, isNetworkStaff(user), String(req.body?.timeZone ?? "UTC").slice(0, 60));
    // The built-in chat does scheduling; videos and ad sales are for keys given those areas.
    const tools = AI_TOOLS.filter((t) => t.area === "schedule").map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema }));
    const actions: { tool: string; ok: boolean; writes: boolean }[] = [];
    let reply = "";

    for (let round = 0; round < 12; round++) {
      const r = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model: env.ASSISTANT_MODEL, max_tokens: 2000, system, tools, messages: history }),
        signal: AbortSignal.timeout(90_000),
      });
      if (!r.ok) {
        console.error("[assistant] model error", r.status, (await r.text()).slice(0, 300));
        throw badRequest(r.status === 401 ? "The assistant's API key was refused. Check ANTHROPIC_API_KEY." : "The assistant couldn't answer just now. Try again.", "ASSISTANT_ERROR");
      }
      const msg = (await r.json()) as { content: Block[]; stop_reason: string };
      const text = msg.content.filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
      if (text) reply = text;
      const calls = msg.content.filter((b) => b.type === "tool_use");
      if (msg.stop_reason !== "tool_use" || calls.length === 0) break;

      history.push({ role: "assistant", content: msg.content });
      const results = [];
      for (const c of calls) {
        const out = await runAiTool(user, "assistant", ["schedule"], c.name!, c.input ?? {});
        actions.push({ tool: c.name!, ok: out.ok, writes: Boolean(AI_TOOLS.find((t) => t.name === c.name)?.writes) });
        results.push({ type: "tool_result", tool_use_id: c.id, content: JSON.stringify(out.result).slice(0, 60_000), is_error: !out.ok });
      }
      history.push({ role: "user", content: results });
    }
    ok(res, { reply: reply || "I ran out of steps before finishing. Tell me which part to continue with.", actions });
  })
);

export default router;
