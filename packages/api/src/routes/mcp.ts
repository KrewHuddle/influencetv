/**
 * MCP endpoint (Model Context Protocol, Streamable HTTP, stateless).
 *
 *   POST /api/mcp            Authorization: Bearer <access key>
 *   POST /api/mcp/k/<key>    for clients that can only be given a URL
 *
 * Lets an outside assistant (Claude and others) schedule and run the network
 * with the tools in services/aiTools.ts. A key acts as the person who made it.
 * JSON-RPC 2.0; every request gets a plain JSON response (no event stream).
 */
import { createHash } from "node:crypto";
import { Router, type Request, type Response, type Router as ExpressRouter } from "express";
import { query } from "../config/database";
import { AI_TOOLS, runAiTool } from "../services/aiTools";
import type { AuthUser } from "../types";

const router: ExpressRouter = Router();

const PROTOCOLS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const INSTRUCTIONS =
  "Influence TV Network scheduling. Each channel airs its schedule around the clock; empty time airs a holding screen. " +
  "Start with platform_status or list_channels. Give every time as ISO 8601 with a UTC offset, in the person's own time zone. " +
  "Before removing slots or changing more than one day, say what you are about to do and get a yes.";

export const hashKey = (key: string) => createHash("sha256").update(key).digest("hex");

async function userForKey(key: string | undefined): Promise<AuthUser | null> {
  if (!key || !key.startsWith("itv_") || key.length > 200) return null;
  const { rows } = await query<{ key_id: string; id: string; email: string; role: AuthUser["role"]; subscription_plan: AuthUser["plan"]; stripe_account_id: string | null }>(
    `SELECT k.id AS key_id, u.id, u.email, u.role, u.subscription_plan, u.stripe_account_id
     FROM ai_access_keys k JOIN users u ON u.id = k.user_id
     WHERE k.key_hash = $1 AND k.revoked_at IS NULL AND u.is_active
       AND (u.suspended_until IS NULL OR u.suspended_until < NOW())`,
    [hashKey(key)]
  );
  const u = rows[0];
  if (!u) return null;
  void query("UPDATE ai_access_keys SET last_used_at = NOW() WHERE id = $1", [u.key_id]).catch(() => undefined);
  return { id: u.id, email: u.email, role: u.role, plan: u.subscription_plan, stripeAccountId: u.stripe_account_id };
}

interface Rpc { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> }
const result = (id: Rpc["id"], r: unknown) => ({ jsonrpc: "2.0", id, result: r });
const error = (id: Rpc["id"], code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

async function handle(user: AuthUser, msg: Rpc): Promise<unknown | null> {
  if (msg.jsonrpc !== "2.0" || typeof msg.method !== "string") return error(msg.id, -32600, "Invalid request");
  const isNotification = msg.id === undefined || msg.id === null;
  switch (msg.method) {
    case "initialize": {
      const asked = String(msg.params?.protocolVersion ?? "");
      return result(msg.id, {
        protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "influence-tv-network", title: "Influence TV Network", version: "1.0.0" },
        instructions: INSTRUCTIONS,
      });
    }
    case "ping":
      return result(msg.id, {});
    case "tools/list":
      return result(msg.id, {
        tools: AI_TOOLS.map((t) => ({
          name: t.name,
          description: t.description,
          inputSchema: t.inputSchema,
          annotations: { readOnlyHint: !t.writes, destructiveHint: t.name === "remove_slot", openWorldHint: false },
        })),
      });
    case "tools/call": {
      const name = String(msg.params?.name ?? "");
      if (!AI_TOOLS.some((t) => t.name === name)) return error(msg.id, -32602, `Unknown tool: ${name}`);
      const out = await runAiTool(user, "mcp", name, (msg.params?.arguments as Record<string, unknown>) ?? {});
      return result(msg.id, { content: [{ type: "text", text: JSON.stringify(out.result) }], isError: !out.ok });
    }
    default:
      if (isNotification) return null; // e.g. notifications/initialized
      return error(msg.id, -32601, `Method not found: ${msg.method}`);
  }
}

async function post(req: Request, res: Response) {
  const bearer = /^Bearer\s+(.+)$/i.exec(req.headers.authorization ?? "")?.[1];
  const user = await userForKey(req.params.key ?? bearer);
  if (!user) {
    res.status(401).set("WWW-Authenticate", "Bearer").json(error(null, -32001, "Missing or invalid access key"));
    return;
  }
  const body = req.body as Rpc | Rpc[];
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map((m) => handle(user, m)))).filter((r) => r !== null);
    if (out.length) res.json(out);
    else res.status(202).end();
    return;
  }
  const out = await handle(user, body ?? {});
  if (out === null) res.status(202).end();
  else res.json(out);
}

const safe = (req: Request, res: Response) =>
  post(req, res).catch((err) => {
    console.error("[mcp]", err);
    if (!res.headersSent) res.status(500).json(error(null, -32603, "Internal error"));
  });

router.post("/", safe);
router.post("/k/:key", safe);
// No server-initiated stream is offered.
router.get(["/", "/k/:key"], (_req, res) => res.status(405).set("Allow", "POST").end());
router.delete(["/", "/k/:key"], (_req, res) => res.status(405).set("Allow", "POST").end());

export default router;
