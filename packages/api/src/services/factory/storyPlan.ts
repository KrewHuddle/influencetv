/**
 * Episode planning: split one long source into micro-episodes.
 *
 * Two providers, same output shape:
 *   heuristic  — cut points from scene changes + silences, greedy fill to the target length.
 *                Free, deterministic, always available.
 *   anthropic  — Claude reads the timed transcript and the candidate cut points and proposes
 *                titled episodes with synopses and hooks. Output is schema-constrained, then
 *                every boundary is snapped to a real cut point by this code.
 *
 * A plan is only a suggestion: it becomes draft EDLs that a person edits and approves.
 * AI output never touches rights status.
 */
import { createHash } from "crypto";
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { query } from "../../config/database";
import type { Scene, Silence, TranscriptSegment } from "./analysis";

export interface PlannedEpisode { title: string; synopsis: string | null; hook: string | null; start: number; end: number }
export interface EpisodePlan {
  seriesTitle: string | null;
  logline: string | null;
  contentNotes: string[];
  episodes: PlannedEpisode[];
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

// ───────────────────────── cut points ─────────────────────────
export interface CutPoint { t: number; kind: "scene" | "silence" | "both" | "edge" }

/** Scene starts and silence midpoints, merged when within 1.5s (a cut inside a pause is the best place to split). */
export function cutPoints(scenes: Scene[], silences: Silence[], duration: number): CutPoint[] {
  const pts: CutPoint[] = [{ t: 0, kind: "edge" }];
  const sil = silences.map((s) => (s.start + s.end) / 2);
  const sceneTs = scenes.map((s) => s.start).filter((t) => t > 0);
  for (const t of sceneTs) {
    const near = sil.some((m) => Math.abs(m - t) <= 1.5);
    pts.push({ t: round3(t), kind: near ? "both" : "scene" });
  }
  for (const m of sil) {
    if (!sceneTs.some((t) => Math.abs(t - m) <= 1.5) && m > 0 && m < duration) pts.push({ t: round3(m), kind: "silence" });
  }
  pts.push({ t: round3(duration), kind: "edge" });
  return pts.sort((a, b) => a.t - b.t).filter((p, i, a) => i === 0 || p.t - a[i - 1].t > 0.25);
}

const KIND_WEIGHT: Record<CutPoint["kind"], number> = { both: 0, silence: 0.15, scene: 0.3, edge: 0 };

/**
 * Bump whenever `heuristicPlan()` can produce a different plan for the same
 * input (cut points + target). It is part of the heuristic plan's cache key in
 * `routes/factoryProduction.ts`: without it, a saved plan from an older
 * algorithm is returned for ever, since the input itself never changes.
 * History: 1 = original greedy split; 2 = hard ceiling of target + 5% (#113).
 */
export const HEURISTIC_PLANNER_VERSION = 2;

/** An episode may run this much over the target (5%) before it is split instead. */
export const EPISODE_TOLERANCE = 0.05;
/** The longest episode a plan may contain for `target`. */
export const episodeCeiling = (target: number) => round3(target * (1 + EPISODE_TOLERANCE));

/**
 * Greedy split: each episode ends at the best-scoring cut point near the target
 * length, and never runs past the ceiling (target + 5%). The target is a hard
 * limit because the clock the series airs on packs episodes into a program
 * segment of that length: an episode that overshoots never airs. When no cut
 * point sits inside the window, the nearest earlier cut is used; with none at
 * all the episode is hard-cut at the aim point.
 */
export function heuristicPlan(points: CutPoint[], duration: number, target: number): EpisodePlan {
  const episodes: PlannedEpisode[] = [];
  const ceiling = episodeCeiling(target);
  const minLen = Math.min(20, target * 0.25);
  let start = 0;
  while (duration - start > 0.5) {
    const remaining = duration - start;
    if (remaining <= ceiling) {
      episodes.push({ title: `Part ${episodes.length + 1}`, synopsis: null, hook: null, start: round3(start), end: round3(duration) });
      break;
    }
    // Spread what is left evenly over the fewest episodes that fit the target,
    // so the last one isn't a short stub.
    const aim = remaining / Math.ceil(remaining / target);
    const lo = start + aim * 0.7, hi = start + Math.min(aim * 1.3, ceiling);
    const candidates = points.filter((p) => p.t >= lo && p.t <= hi && p.kind !== "edge");
    let end: number;
    if (candidates.length) {
      const best = candidates
        .map((p) => ({ p, cost: Math.abs(p.t - (start + aim)) / aim + KIND_WEIGHT[p.kind] }))
        .sort((a, b) => a.cost - b.cost)[0];
      end = best.p.t;
    } else {
      // Nothing in the window: the nearest earlier cut beats overshooting the ceiling.
      const earlier = points.filter((p) => p.kind !== "edge" && p.t > start + minLen && p.t < lo).pop();
      end = earlier ? earlier.t : start + aim;
    }
    episodes.push({ title: `Part ${episodes.length + 1}`, synopsis: null, hook: null, start: round3(start), end: round3(end) });
    start = end;
  }
  return { seriesTitle: null, logline: null, contentNotes: [], episodes };
}

/** Snap a time to the nearest cut point within `tolerance` seconds. */
function snap(t: number, points: CutPoint[], tolerance: number): number {
  let best = t, bestD = tolerance + 1;
  for (const p of points) {
    const d = Math.abs(p.t - t);
    if (d < bestD) { best = p.t; bestD = d; }
  }
  return bestD <= tolerance ? best : round3(t);
}

/** Make AI boundaries safe: inside the source, ordered, non-overlapping, snapped to cuts, sane lengths. */
export function sanitizePlan(plan: EpisodePlan, points: CutPoint[], duration: number, target: number): EpisodePlan {
  const sorted = [...plan.episodes]
    .filter((e) => Number.isFinite(e.start) && Number.isFinite(e.end))
    .sort((a, b) => a.start - b.start);
  const out: PlannedEpisode[] = [];
  let prevEnd = 0;
  for (const e of sorted) {
    let start = snap(Math.max(0, Math.min(e.start, duration)), points, 8);
    const end = snap(Math.max(0, Math.min(e.end, duration)), points, 8);
    if (start < prevEnd) start = prevEnd;
    const len = end - start;
    if (len < Math.min(20, target * 0.25) || len > target * 3) continue;
    out.push({ ...e, start: round3(start), end: round3(end) });
    prevEnd = end;
  }
  return { ...plan, episodes: out.map((e, i) => ({ ...e, title: e.title?.trim() || `Part ${i + 1}` })) };
}

// ───────────────────────── AI provider (Claude) ─────────────────────────
/** USD per million tokens. Only priced models may run, so spend can be capped. */
const PRICES: Record<string, { in: number; out: number }> = {
  "claude-opus-5-5": { in: 4, out: 20 },
  "claude-sonnet-5-5": { in: 2, out: 10 },
  "claude-haiku-5-5": { in: 0.1, out: 0.5 },
};
const MAX_OUTPUT_TOKENS = 16000;
const MAX_INPUT_TOKENS = 400_000;

export function aiConfig() {
  const model = process.env.FACTORY_AI_MODEL || "claude-opus-5-5";
  const effort = (process.env.FACTORY_AI_EFFORT || "medium") as "low" | "medium" | "high";
  return { enabled: !!process.env.ANTHROPIC_API_KEY, model, effort, priced: model in PRICES };
}

const centsFor = (model: string, input: number, output: number) => {
  const p = PRICES[model];
  return p ? ((input * p.in + output * p.out) / 1_000_000) * 100 : 0;
};

export async function aiSpendThisMonthCents(): Promise<number> {
  const { rows } = await query<{ c: string | null }>(
    `SELECT SUM(cost_cents) c FROM processing_costs WHERE category = 'ai' AND created_at >= date_trunc('month', NOW())`
  );
  return Number(rows[0]?.c ?? 0);
}

export async function aiBudgetCents(): Promise<number> {
  const { rows } = await query<{ ai_budget_cents: number }>(`SELECT ai_budget_cents FROM factory_settings WHERE id`);
  return rows[0]?.ai_budget_cents ?? 0;
}

export class AiUnavailableError extends Error {}

const SYSTEM = `You are a story editor for a family-friendly streaming network. You split a long public-domain film or TV episode into short serialized micro-episodes.

Rules:
- Episodes are contiguous ranges of the source, in order, without overlap. Gaps are allowed only to drop opening/closing credits or dead air.
- Each episode should be close to the target length and end on a natural break: a scene change, a pause, ideally a moment of suspense or resolution.
- The target length is a ceiling, not a suggestion: no episode may run longer than the maximum episode length given (target + 5%), because the broadcast clock packs episodes into a program segment of that length and a longer episode never airs. When the natural break falls past the ceiling, cut at an earlier break instead.
- Only use start_seconds/end_seconds values from the candidate cut points list.
- Titles are short (2–6 words), no episode numbers. Synopsis: one or two sentences, no spoilers beyond the episode. Hook: one sentence that makes a viewer want the next episode.
- content_notes lists anything a reviewer should check before broadcast (violence, period stereotypes, smoking, brand logos, music that may carry separate rights). Empty if none.
- Work only from the transcript and timings given. Do not invent plot that is not supported by the transcript.`;

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["series_title", "logline", "episodes", "content_notes"],
  properties: {
    series_title: { type: "string" },
    logline: { type: "string" },
    episodes: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["title", "synopsis", "hook", "start_seconds", "end_seconds"],
        properties: {
          title: { type: "string" },
          synopsis: { type: "string" },
          hook: { type: "string" },
          start_seconds: { type: "number" },
          end_seconds: { type: "number" },
        },
      },
    },
    content_notes: { type: "array", items: { type: "string" } },
  },
} as const;

const aiResultSchema = z.object({
  series_title: z.string().max(300),
  logline: z.string().max(2000),
  episodes: z.array(z.object({
    title: z.string().max(300), synopsis: z.string().max(4000), hook: z.string().max(2000),
    start_seconds: z.number(), end_seconds: z.number(),
  })).max(200),
  content_notes: z.array(z.string().max(1000)).max(50),
});

function fmt(t: number): string {
  const m = Math.floor(t / 60), s = Math.floor(t % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** The user message: metadata, cut points, and the timed transcript. Deterministic for caching by hash. */
export function buildPlanPrompt(input: {
  title: string; year: number | null; duration: number; target: number;
  points: CutPoint[]; segments: TranscriptSegment[];
}): string {
  const lines = input.segments.map((s) => `[${s.start.toFixed(1)}] ${s.text}`);
  return [
    `Title: ${input.title}${input.year ? ` (${input.year})` : ""}`,
    `Source duration: ${input.duration.toFixed(1)} seconds (${fmt(input.duration)})`,
    `Target episode length: ${input.target} seconds`,
    `Maximum episode length: ${episodeCeiling(input.target)} seconds (hard ceiling; no episode may be longer)`,
    "",
    "Candidate cut points (seconds; kind):",
    input.points.map((p) => `${p.t.toFixed(1)} ${p.kind}`).join("\n"),
    "",
    "Timed transcript ([start seconds] text):",
    lines.length ? lines.join("\n") : "(no dialogue was transcribed)",
  ].join("\n");
}

export function hashInput(...parts: string[]): string {
  return createHash("sha256").update(parts.join("\u0000")).digest("hex");
}

export interface AiPlanResult { plan: EpisodePlan; model: string; inputTokens: number; outputTokens: number; costCents: number }

/**
 * Ask Claude for an episode plan. Enforces the monthly AI budget before the call
 * using a worst-case estimate (counted input + max output), and records the
 * actual cost afterwards. Throws AiUnavailableError when it can't or shouldn't run.
 */
export async function aiPlan(userPrompt: string, ref: { assetId: string; jobRef: string }): Promise<AiPlanResult> {
  const cfg = aiConfig();
  if (!cfg.enabled) throw new AiUnavailableError("ANTHROPIC_API_KEY is not set");
  if (!cfg.priced) throw new AiUnavailableError(`No price is configured for model ${cfg.model}; spend can't be capped`);
  const client = new Anthropic();

  const counted = await client.messages.countTokens({
    model: cfg.model, system: SYSTEM, messages: [{ role: "user", content: userPrompt }],
  });
  if (counted.input_tokens > MAX_INPUT_TOKENS) {
    throw new AiUnavailableError(`Transcript is too long for one request (${counted.input_tokens} tokens)`);
  }
  const worst = centsFor(cfg.model, counted.input_tokens, MAX_OUTPUT_TOKENS);
  const [spent, budget] = await Promise.all([aiSpendThisMonthCents(), aiBudgetCents()]);
  if (spent + worst > budget) {
    throw new AiUnavailableError(
      `Monthly AI budget would be exceeded (spent ${(spent / 100).toFixed(2)} of ${(budget / 100).toFixed(2)} USD; this request could cost up to ${(worst / 100).toFixed(2)})`
    );
  }

  // `effort` is a current API field the installed SDK (0.72) does not type yet.
  const outputConfig = { format: { type: "json_schema", schema: SCHEMA }, effort: cfg.effort } as unknown as Anthropic.OutputConfig;
  let resp: Anthropic.Message;
  try {
    resp = await client.messages.create({
      model: cfg.model,
      max_tokens: MAX_OUTPUT_TOKENS,
      system: SYSTEM,
      output_config: outputConfig,
      messages: [{ role: "user", content: userPrompt }],
    });
  } catch (err) {
    if (err instanceof Anthropic.RateLimitError) throw new AiUnavailableError("AI provider rate limit reached; try again later");
    if (err instanceof Anthropic.AuthenticationError) throw new AiUnavailableError("AI provider rejected the API key");
    if (err instanceof Anthropic.APIError) throw new AiUnavailableError(`AI provider error ${err.status ?? ""}: ${err.message}`.trim());
    throw err;
  }

  const inputTokens = resp.usage.input_tokens + (resp.usage.cache_read_input_tokens ?? 0) + (resp.usage.cache_creation_input_tokens ?? 0);
  const outputTokens = resp.usage.output_tokens;
  const costCents = centsFor(cfg.model, inputTokens, outputTokens);
  await query(
    `INSERT INTO processing_costs (category, provider, asset_id, job_ref, quantity, unit, cost_cents, is_estimate)
     VALUES ('ai', $1, $2, $3, $4, 'tokens', $5, true)`,
    [`anthropic:${cfg.model}`, ref.assetId, ref.jobRef, inputTokens + outputTokens, costCents]
  );

  if (resp.stop_reason === "refusal") throw new AiUnavailableError("The model declined this request");
  if (resp.stop_reason === "max_tokens") throw new AiUnavailableError("The model ran out of output space before finishing the plan");
  const block = resp.content.find((b) => b.type === "text");
  if (!block || block.type !== "text") throw new AiUnavailableError("The model returned no plan");
  let parsed: z.infer<typeof aiResultSchema>;
  try {
    parsed = aiResultSchema.parse(JSON.parse(block.text));
  } catch {
    throw new AiUnavailableError("The model's plan did not match the expected format");
  }
  return {
    model: cfg.model, inputTokens, outputTokens, costCents,
    plan: {
      seriesTitle: parsed.series_title.trim() || null,
      logline: parsed.logline.trim() || null,
      contentNotes: parsed.content_notes,
      episodes: parsed.episodes.map((e) => ({
        title: e.title, synopsis: e.synopsis || null, hook: e.hook || null, start: e.start_seconds, end: e.end_seconds,
      })),
    },
  };
}
