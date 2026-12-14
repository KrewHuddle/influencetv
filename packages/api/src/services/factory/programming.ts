/**
 * Transit TV programming: turns programming clocks and dayparts into concrete
 * schedule items. Pure code, no database: the route loads the inputs and writes
 * the result into the existing `schedule` table, where PlayoutEngine airs it.
 *
 * How a schedule is built
 * - Time is walked from the window start. At each moment the active block is the
 *   highest-priority block whose local days/times (channel time zone) cover it.
 * - Inside a block the block's clock repeats. Each pass of the clock plays its
 *   segments in order, back to back (no dead air between them):
 *     ident / transition  the clock's ident / transition video, if one is set
 *     program             episodes packed into the segment's length, drawn from
 *                         one collection per pass, rotating through the block's
 *                         collections; inside a collection episodes air in
 *                         series order, so a viewer sees episode 2 after 1
 *     ad_break            an ad break of the segment's length, capped by the
 *                         collection's advertising rules (none when it allows no
 *                         ads); the ad decision engine fills it at air time
 * - An episode does not repeat within the block's min_repeat_hours, counting
 *   what already aired on the channel and what this run placed.
 * - Existing rows (manual programming, live shows) are left alone and skipped.
 * - Time with nothing eligible is left empty and reported; PlayoutEngine fills
 *   empty time with filler, so the channel never goes to dead air.
 */
import { z } from "zod";

export const SEGMENT_KINDS = ["ident", "program", "ad_break", "transition"] as const;
export type SegmentKind = (typeof SEGMENT_KINDS)[number];

export const segmentsSchema = z
  .array(z.object({
    kind: z.enum(SEGMENT_KINDS),
    seconds: z.number().int().min(1).max(3600),
    label: z.string().trim().max(120).optional(),
  }))
  .min(1)
  .max(20)
  .refine((s) => s.some((x) => x.kind === "program"), "A clock needs at least one program segment")
  .refine((s) => s.reduce((n, x) => n + x.seconds, 0) <= 4 * 3600, "A clock can be at most four hours long");
export type ClockSegment = z.infer<typeof segmentsSchema>[number];

export const clockSeconds = (segments: ClockSegment[]): number => segments.reduce((n, s) => n + s.seconds, 0);

export interface ClipRef { videoId: string; title: string; durationSeconds: number }

export interface ProgrammingClock {
  id: string;
  name: string;
  segments: ClockSegment[];
  ident: ClipRef | null;
  transition: ClipRef | null;
}

export interface ProgrammingBlock {
  id: string;
  name: string;
  clockId: string;
  collectionIds: string[];
  daysOfWeek: number[];
  /** "HH:MM" or "HH:MM:SS", local to the channel. end < start runs past midnight; end = start is all day. */
  startTime: string;
  endTime: string;
  priority: number;
  minRepeatHours: number;
}

export interface CollectionRules { id: string; name: string; adsAllowed: boolean; maxAdSeconds: number }

/** A published episode that may air. Candidates of a collection come in airing order. */
export interface Candidate {
  videoId: string;
  episodeId: string;
  seriesId: string;
  /** Shown in warnings; falls back to seriesId. */
  seriesTitle?: string;
  title: string;
  durationSeconds: number;
}

export interface Interval { startMs: number; endMs: number }

export interface ScheduleItem {
  kind: "video" | "ad_break";
  segment: SegmentKind;
  blockId: string;
  collectionId: string | null;
  videoId: string | null;
  episodeId: string | null;
  title: string;
  startMs: number;
  endMs: number;
}

export interface GenerateInput {
  fromMs: number;
  toMs: number;
  timezone: string;
  blocks: ProgrammingBlock[];
  clocks: Map<string, ProgrammingClock>;
  collections: Map<string, CollectionRules>;
  /** Eligible episodes per collection id, in airing order. */
  candidates: Map<string, Candidate[]>;
  /** Times already taken on the channel (manual rows, live shows). */
  busy: Interval[];
  /** Last time each video aired on the channel before the window. */
  lastAired: Map<string, number>;
}

export interface GenerateResult {
  items: ScheduleItem[];
  warnings: string[];
  stats: {
    episodes: number; adBreaks: number; programSeconds: number; adSeconds: number; identSeconds: number; gapSeconds: number;
    /** Candidate episodes that can never air: longer than every program segment of the clocks their blocks use. */
    skippedTooLong: number;
  };
}

export const MAX_WINDOW_DAYS = 14;
const MAX_WARNINGS = 50;

// ───────────────────────── time zone helpers ─────────────────────────
export function isTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function formatter(tz: string): Intl.DateTimeFormat {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz, weekday: "short", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
    });
    fmtCache.set(tz, f);
  }
  return f;
}
const DOW: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** Day of week (0 = Sunday) and seconds since local midnight at `ms` in `tz`. */
export function localClock(ms: number, tz: string): { dow: number; seconds: number; label: string } {
  const parts = Object.fromEntries(formatter(tz).formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  const seconds = Number(parts.hour) * 3600 + Number(parts.minute) * 60 + Number(parts.second);
  return { dow: DOW[parts.weekday], seconds, label: `${parts.weekday} ${parts.hour}:${parts.minute}` };
}

export function timeToSeconds(t: string): number {
  const m = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(t);
  if (!m) throw new Error(`Invalid time "${t}"`);
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] ?? 0);
}

function covers(b: ProgrammingBlock, dow: number, sec: number): boolean {
  const s = timeToSeconds(b.startTime);
  const e = timeToSeconds(b.endTime);
  if (s === e) return b.daysOfWeek.includes(dow);
  if (s < e) return b.daysOfWeek.includes(dow) && sec >= s && sec < e;
  // Past midnight: the evening part belongs to `dow`, the morning part to the day before.
  return (b.daysOfWeek.includes(dow) && sec >= s) || (b.daysOfWeek.includes((dow + 6) % 7) && sec < e);
}

/** The block on air at `ms` (highest priority; earlier in the list wins a tie). */
export function activeBlock(blocks: ProgrammingBlock[], ms: number, tz: string): ProgrammingBlock | null {
  const { dow, seconds } = localClock(ms, tz);
  let best: ProgrammingBlock | null = null;
  for (const b of blocks) if (covers(b, dow, seconds) && (!best || b.priority > best.priority)) best = b;
  return best;
}

/**
 * The first moment after `ms` (and no later than `limitMs`) when the active block
 * changes. Block edges fall on whole local minutes, so minute steps find them
 * exactly, across DST changes too.
 */
export function nextBlockChange(blocks: ProgrammingBlock[], ms: number, limitMs: number, tz: string): number {
  const current = activeBlock(blocks, ms, tz)?.id ?? null;
  let t = Math.floor(ms / 60_000) * 60_000 + 60_000;
  while (t < limitMs) {
    if ((activeBlock(blocks, t, tz)?.id ?? null) !== current) return t;
    t += 60_000;
  }
  return limitMs;
}

// ───────────────────────── generation ─────────────────────────
export function generateSchedule(input: GenerateInput): GenerateResult {
  const { fromMs, toMs, timezone: tz, blocks, clocks, collections, candidates } = input;
  if (!isTimeZone(tz)) throw new Error(`Unknown time zone "${tz}"`);
  if (!(toMs > fromMs)) throw new Error("The window must end after it starts");
  if (toMs - fromMs > MAX_WINDOW_DAYS * 86_400_000) throw new Error(`A window can be at most ${MAX_WINDOW_DAYS} days`);

  const items: ScheduleItem[] = [];
  const warnings = new Set<string>();
  const warn = (w: string) => { if (warnings.size < MAX_WARNINGS) warnings.add(w); };
  const stats = { episodes: 0, adBreaks: 0, programSeconds: 0, adSeconds: 0, identSeconds: 0, gapSeconds: 0, skippedTooLong: 0 };
  const lastAired = new Map(input.lastAired);
  const busy = [...input.busy].filter((b) => b.endMs > fromMs && b.startMs < toMs).sort((a, b) => a.startMs - b.startMs);
  // Rotation state: next collection per block, next episode per collection.
  const nextCollection = new Map<string, number>();
  const nextEpisode = new Map<string, number>();

  for (const b of blocks) {
    if (!clocks.has(b.clockId)) warn(`Block "${b.name}" uses a clock that no longer exists; it is skipped.`);
    for (const c of b.collectionIds) if (!collections.has(c)) warn(`Block "${b.name}" lists a collection that is archived or missing.`);
  }
  const usable = blocks.filter((b) => clocks.has(b.clockId));
  reportTooLong(usable);

  const label = (ms: number) => localClock(ms, tz).label;
  let cursor = Math.ceil(fromMs / 1000) * 1000;
  let blockEnd = -1;
  let block: ProgrammingBlock | null = null;

  while (cursor < toMs) {
    const taken = busy.find((b) => b.startMs <= cursor && b.endMs > cursor);
    if (taken) { cursor = taken.endMs; continue; }
    const nextBusy = busy.find((b) => b.startMs > cursor)?.startMs ?? Infinity;

    if (cursor >= blockEnd || !block) {
      block = activeBlock(usable, cursor, tz);
      blockEnd = nextBlockChange(usable, cursor, toMs, tz);
    }
    const limit = Math.min(blockEnd, toMs, nextBusy);
    if (!block) {
      stats.gapSeconds += (limit - cursor) / 1000;
      cursor = limit;
      continue;
    }

    const pass = clockPass(block, cursor, limit);
    if (!pass) {
      // A gap shorter than the shortest possible pass (before a manual show, a
      // block change or the window end) is normal: filler covers it, no warning.
      const shortest = shortestPassSeconds(block);
      if (Number.isFinite(shortest) && (limit - cursor) / 1000 < shortest) {
        stats.gapSeconds += (limit - cursor) / 1000;
        cursor = limit;
        continue;
      }
      warn(`"${block.name}": nothing eligible to air from ${label(cursor)} (every episode is longer than the program segment, aired within ${block.minRepeatHours} h, or there are none).`);
      stats.gapSeconds += (limit - cursor) / 1000;
      cursor = limit;
      continue;
    }
    items.push(...pass.items);
    cursor = pass.endMs;
  }

  for (const it of items) {
    const secs = (it.endMs - it.startMs) / 1000;
    if (it.kind === "ad_break") { stats.adBreaks += 1; stats.adSeconds += secs; }
    else if (it.segment === "program") { stats.episodes += 1; stats.programSeconds += secs; }
    else stats.identSeconds += secs;
  }
  stats.gapSeconds = Math.round(stats.gapSeconds);
  return { items, warnings: [...warnings], stats };

  function clockPass(b: ProgrammingBlock, startMs: number, limitMs: number): { items: ScheduleItem[]; endMs: number } | null {
    const clock = clocks.get(b.clockId)!;
    const out: ScheduleItem[] = [];
    let t = startMs;
    let programCollection = null as string | null;
    let programmed = false;
    const cols = b.collectionIds.filter((c) => collections.has(c));
    const first = nextCollection.get(b.id) ?? 0;

    for (const seg of clock.segments) {
      if (seg.kind === "ident" || seg.kind === "transition") {
        const clip = seg.kind === "ident" ? clock.ident : clock.transition;
        if (!clip) continue;
        const end = t + clip.durationSeconds * 1000;
        if (end > limitMs) break;
        if (clip.durationSeconds > seg.seconds + 1) warn(`Clock "${clock.name}": the ${seg.kind} video runs ${clip.durationSeconds}s, longer than its ${seg.seconds}s segment.`);
        out.push(item("video", seg.kind, b, null, clip.videoId, null, clip.title, t, end));
        t = end;
      } else if (seg.kind === "program") {
        // One collection per pass; the next collection gets a turn if this one has
        // nothing. Later program segments of the same pass stay with it.
        const order: string[] = programCollection ? [programCollection] : cols.map((_, k) => cols[(first + k) % cols.length]);
        let filled = false;
        for (const cid of order) {
          let packed = 0;
          for (;;) {
            const pick = nextFit(cid, b, seg.seconds - packed, t, limitMs);
            if (!pick) break;
            const end = t + pick.durationSeconds * 1000;
            out.push(item("video", "program", b, cid, pick.videoId, pick.episodeId, pick.title, t, end));
            lastAired.set(pick.videoId, t);
            packed += pick.durationSeconds;
            t = end;
            filled = true;
          }
          if (filled) { programCollection = cid; break; }
        }
        if (!filled && !programmed) return null;
        if (filled) programmed = true;
      } else if (seg.kind === "ad_break") {
        // Ads follow program content; a pass with no program airs no ads.
        const rules = programCollection ? collections.get(programCollection) : null;
        if (!programmed || !rules?.adsAllowed) continue;
        const secs = Math.min(seg.seconds, rules.maxAdSeconds);
        if (secs <= 0) continue;
        const end = t + secs * 1000;
        if (end > limitMs) break;
        out.push(item("ad_break", "ad_break", b, programCollection, null, null, "Ad break", t, end));
        t = end;
      }
    }
    if (!programmed) return null;
    const idx = cols.indexOf(programCollection!);
    nextCollection.set(b.id, (idx + 1) % cols.length);
    return { items: out, endMs: t };
  }

  /**
   * Episodes longer than every program segment they could be packed into never
   * air, however often the clock passes. Say so once per episode, otherwise a
   * missing episode looks like healthy output (the pilot aired one of two
   * episodes 310 times with no warning).
   */
  function reportTooLong(usableBlocks: ProgrammingBlock[]) {
    const budget = new Map<string, number>(); // collection id → largest program segment of any clock airing it
    for (const b of usableBlocks) {
      const max = Math.max(0, ...clocks.get(b.clockId)!.segments.filter((g) => g.kind === "program").map((g) => g.seconds));
      for (const cid of b.collectionIds) if (collections.has(cid)) budget.set(cid, Math.max(budget.get(cid) ?? 0, max));
    }
    for (const [cid, max] of budget) {
      const name = collections.get(cid)?.name ?? cid;
      for (const c of candidates.get(cid) ?? []) {
        if (c.durationSeconds <= max) continue;
        stats.skippedTooLong += 1;
        warn(`"${name}": episode "${c.title}" (series "${c.seriesTitle ?? c.seriesId}") runs ${Math.round(c.durationSeconds)}s, longer than the ${max}s program segment; it never airs.`);
      }
    }
  }

  /** Seconds of the shortest pass the block could ever air (ident + shortest fitting episode). */
  function shortestPassSeconds(b: ProgrammingBlock): number {
    const clock = clocks.get(b.clockId)!;
    const maxProgram = Math.max(0, ...clock.segments.filter((g) => g.kind === "program").map((g) => g.seconds));
    let shortest = Infinity;
    for (const cid of b.collectionIds) {
      for (const c of candidates.get(cid) ?? []) if (c.durationSeconds > 0 && c.durationSeconds <= maxProgram) shortest = Math.min(shortest, c.durationSeconds);
    }
    // Clips that air before the first program segment.
    const firstProgram = clock.segments.findIndex((g) => g.kind === "program");
    const lead = clock.segments.slice(0, firstProgram).reduce((n, g) => {
      const clip = g.kind === "ident" ? clock.ident : g.kind === "transition" ? clock.transition : null;
      return n + (clip?.durationSeconds ?? 0);
    }, 0);
    return shortest + lead;
  }

  /** The next episode of `cid` (in series order) that fits and isn't a repeat. */
  function nextFit(cid: string, b: ProgrammingBlock, budgetSeconds: number, atMs: number, limitMs: number): Candidate | null {
    const list = candidates.get(cid) ?? [];
    if (!list.length) return null;
    const start = nextEpisode.get(cid) ?? 0;
    const repeatMs = b.minRepeatHours * 3_600_000;
    for (let k = 0; k < list.length; k++) {
      const i = (start + k) % list.length;
      const c = list[i];
      if (c.durationSeconds <= 0 || c.durationSeconds > budgetSeconds) continue;
      if (atMs + c.durationSeconds * 1000 > limitMs) continue;
      const last = lastAired.get(c.videoId);
      if (last !== undefined && atMs - last < repeatMs) continue;
      nextEpisode.set(cid, (i + 1) % list.length);
      return c;
    }
    return null;
  }
}

function item(
  kind: ScheduleItem["kind"], segment: SegmentKind, b: ProgrammingBlock, collectionId: string | null,
  videoId: string | null, episodeId: string | null, title: string, startMs: number, endMs: number,
): ScheduleItem {
  return { kind, segment, blockId: b.id, collectionId, videoId, episodeId, title, startMs, endMs };
}
