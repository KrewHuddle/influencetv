import {
  activeBlock, generateSchedule, localClock, nextBlockChange, segmentsSchema,
  type Candidate, type CollectionRules, type GenerateInput, type ProgrammingBlock, type ProgrammingClock, type ScheduleItem,
} from "../services/factory/programming";

const TZ = "America/New_York";
const at = (iso: string) => Date.parse(iso);
const DEFAULT_SEGMENTS = [
  { kind: "ident" as const, seconds: 5 },
  { kind: "program" as const, seconds: 260 },
  { kind: "ad_break" as const, seconds: 30 },
  { kind: "transition" as const, seconds: 5 },
];

function block(over: Partial<ProgrammingBlock> = {}): ProgrammingBlock {
  return {
    id: "b1", name: "All day", clockId: "k1", collectionIds: ["western"], daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    startTime: "00:00", endTime: "00:00", priority: 0, minRepeatHours: 24, ...over,
  };
}
const ep = (id: string, secs: number, series = "s1"): Candidate => ({ videoId: `v-${id}`, episodeId: `e-${id}`, seriesId: series, title: id, durationSeconds: secs });

function input(over: Partial<GenerateInput> = {}): GenerateInput {
  const clock: ProgrammingClock = { id: "k1", name: "Transit", segments: DEFAULT_SEGMENTS, ident: { videoId: "v-ident", title: "ID", durationSeconds: 5 }, transition: null };
  const rules: CollectionRules = { id: "western", name: "Western", adsAllowed: true, maxAdSeconds: 60 };
  return {
    fromMs: at("2026-12-14T15:00:00Z"), // Mon 10:00 New York
    toMs: at("2026-12-14T15:30:00Z"),
    timezone: TZ,
    blocks: [block()],
    clocks: new Map([["k1", clock]]),
    collections: new Map([["western", rules]]),
    candidates: new Map([["western", [ep("w1", 100), ep("w2", 120), ep("w3", 130)]]]),
    busy: [],
    lastAired: new Map(),
    ...over,
  };
}

function assertNoOverlap(items: ScheduleItem[]) {
  const sorted = [...items].sort((a, b) => a.startMs - b.startMs);
  for (let i = 1; i < sorted.length; i++) expect(sorted[i].startMs).toBeGreaterThanOrEqual(sorted[i - 1].endMs);
  for (const it of items) expect(it.endMs).toBeGreaterThan(it.startMs);
}

describe("programming clocks", () => {
  it("validates segments", () => {
    expect(segmentsSchema.safeParse(DEFAULT_SEGMENTS).success).toBe(true);
    expect(segmentsSchema.safeParse([{ kind: "ad_break", seconds: 30 }]).success).toBe(false);
    expect(segmentsSchema.safeParse([{ kind: "program", seconds: 0 }]).success).toBe(false);
    expect(segmentsSchema.safeParse([{ kind: "commercial", seconds: 30 }]).success).toBe(false);
    expect(segmentsSchema.safeParse([{ kind: "program", seconds: 3600 }, { kind: "program", seconds: 3600 }, { kind: "program", seconds: 3600 }, { kind: "program", seconds: 3600 }, { kind: "program", seconds: 1 }]).success).toBe(false);
  });
});

describe("dayparts in the channel's time zone", () => {
  it("reads local day and time", () => {
    expect(localClock(at("2026-12-13T12:00:00Z"), TZ)).toMatchObject({ dow: 0, seconds: 7 * 3600 });
    expect(localClock(at("2026-12-13T12:00:00Z"), "Asia/Tokyo")).toMatchObject({ dow: 0, seconds: 21 * 3600 });
  });
  it("handles blocks that run past midnight", () => {
    const late = block({ id: "late", daysOfWeek: [5], startTime: "22:00", endTime: "02:00" });
    expect(activeBlock([late], at("2026-12-19T06:00:00Z"), TZ)?.id).toBe("late"); // Sat 01:00 local, from Friday's block
    expect(activeBlock([late], at("2026-12-18T06:00:00Z"), TZ)).toBeNull();        // Fri 01:00 local belongs to Thursday
    expect(activeBlock([late], at("2026-12-19T03:30:00Z"), TZ)?.id).toBe("late"); // Fri 22:30 local
  });
  it("picks the higher priority when blocks overlap", () => {
    const base = block({ id: "base" });
    const prime = block({ id: "prime", startTime: "19:00", endTime: "21:00", priority: 5 });
    expect(activeBlock([base, prime], at("2026-12-15T01:00:00Z"), TZ)?.id).toBe("prime"); // Mon 20:00 local
    expect(activeBlock([base, prime], at("2026-12-14T23:00:00Z"), TZ)?.id).toBe("base");  // Mon 18:00 local
  });
  it("finds block edges across the spring DST change", () => {
    const night = block({ id: "night", startTime: "01:00", endTime: "04:00" });
    // 2026-03-08: 02:00 EST jumps to 03:00 EDT. 01:30 EST = 06:30Z; the block ends 04:00 EDT = 08:00Z.
    expect(nextBlockChange([night], at("2026-03-08T06:30:00Z"), at("2026-03-08T12:00:00Z"), TZ)).toBe(at("2026-03-08T08:00:00Z"));
  });
});

describe("schedule generation", () => {
  it("fills clock passes back to back: ident, packed episodes in series order, ad break", () => {
    const r = generateSchedule(input());
    const kinds = r.items.map((i) => `${i.segment}:${i.title}`);
    expect(kinds.slice(0, 4)).toEqual(["ident:ID", "program:w1", "program:w2", "ad_break:Ad break"]);
    // w3 (130 s) did not fit the 40 s left; it opens the next pass.
    expect(kinds.slice(4, 7)).toEqual(["ident:ID", "program:w3", "ad_break:Ad break"]);
    for (let i = 1; i < 7; i++) expect(r.items[i].startMs).toBe(r.items[i - 1].endMs);
    // Everything aired once; with a 24 h repeat rule the rest of the window is empty and reported.
    expect(r.items).toHaveLength(7);
    expect(r.stats).toMatchObject({ episodes: 3, adBreaks: 2, programSeconds: 350, adSeconds: 60, identSeconds: 10 });
    expect(r.stats.gapSeconds).toBe(1800 - 420);
    expect(r.warnings[0]).toMatch(/nothing eligible/);
    assertNoOverlap(r.items);
  });

  it("loops without repeats limit and never runs past the window", () => {
    const r = generateSchedule(input({ blocks: [block({ minRepeatHours: 0 })], toMs: at("2026-12-14T17:00:00Z") }));
    assertNoOverlap(r.items);
    expect(Math.max(...r.items.map((i) => i.endMs))).toBeLessThanOrEqual(at("2026-12-14T17:00:00Z"));
    expect(r.stats.episodes).toBeGreaterThan(20);
    expect(r.stats.gapSeconds).toBeLessThan(300);
  });

  it("respects what aired before the window", () => {
    const r = generateSchedule(input({ lastAired: new Map([["v-w1", at("2026-12-14T10:00:00Z")]]) }));
    expect(r.items.filter((i) => i.segment === "program").map((i) => i.title)).toEqual(["w2", "w3"]);
  });

  it("applies the collection's advertising rules", () => {
    const capped = generateSchedule(input({ collections: new Map([["western", { id: "western", name: "W", adsAllowed: true, maxAdSeconds: 15 }]]) }));
    expect(capped.items.filter((i) => i.kind === "ad_break").every((i) => i.endMs - i.startMs === 15_000)).toBe(true);
    const none = generateSchedule(input({ collections: new Map([["western", { id: "western", name: "W", adsAllowed: false, maxAdSeconds: 60 }]]) }));
    expect(none.items.some((i) => i.kind === "ad_break")).toBe(false);
  });

  it("skips idents with no video and airs no ads without a program", () => {
    const clock: ProgrammingClock = { id: "k1", name: "Bare", segments: DEFAULT_SEGMENTS, ident: null, transition: null };
    const r = generateSchedule(input({ clocks: new Map([["k1", clock]]), candidates: new Map([["western", []]]) }));
    expect(r.items).toHaveLength(0);
    expect(r.stats.gapSeconds).toBe(1800);
  });

  it("leaves existing programming alone", () => {
    const busy = [{ startMs: at("2026-12-14T15:02:00Z"), endMs: at("2026-12-14T15:10:00Z") }];
    const r = generateSchedule(input({ busy, blocks: [block({ minRepeatHours: 0 })] }));
    assertNoOverlap([...r.items, { ...r.items[0], startMs: busy[0].startMs, endMs: busy[0].endMs }]);
    expect(r.items.some((i) => i.startMs >= busy[0].endMs)).toBe(true);
  });

  it("fills a gap too short for any pass without a warning, but warns when episodes run out", () => {
    // 60 s free before a manual show: shortest pass is ident 5 s + w1 100 s, so filler covers it.
    const busy = [{ startMs: at("2026-12-14T15:01:00Z"), endMs: at("2026-12-14T15:30:00Z") }];
    const short = generateSchedule(input({ busy, blocks: [block({ minRepeatHours: 0 })] }));
    expect(short.items).toHaveLength(0);
    expect(short.warnings).toHaveLength(0);
    expect(short.stats.gapSeconds).toBe(60);
    // Plenty of room but every episode aired an hour ago and the block forbids repeats within 24 h.
    const recent = new Map([["v-w1", at("2026-12-14T14:00:00Z")], ["v-w2", at("2026-12-14T14:00:00Z")], ["v-w3", at("2026-12-14T14:00:00Z")]]);
    const dry = generateSchedule(input({ lastAired: recent }));
    expect(dry.items).toHaveLength(0);
    expect(dry.warnings.some((w) => w.includes("nothing eligible"))).toBe(true);
  });

  it("rotates collections one clock pass at a time", () => {
    const comedy: CollectionRules = { id: "comedy", name: "Comedy", adsAllowed: true, maxAdSeconds: 30 };
    const r = generateSchedule(input({
      blocks: [block({ collectionIds: ["western", "comedy"], minRepeatHours: 0 })],
      collections: new Map([["western", { id: "western", name: "W", adsAllowed: true, maxAdSeconds: 60 }], ["comedy", comedy]]),
      candidates: new Map([["western", [ep("w1", 250)]], ["comedy", [ep("c1", 250, "s2")]]]),
    }));
    const programs = r.items.filter((i) => i.segment === "program").map((i) => i.collectionId);
    expect(programs.slice(0, 4)).toEqual(["western", "comedy", "western", "comedy"]);
  });

  it("only fills the block's hours", () => {
    const morning = block({ startTime: "10:10", endTime: "10:20", minRepeatHours: 0 });
    const r = generateSchedule(input({ blocks: [morning] }));
    expect(r.items.length).toBeGreaterThan(0);
    expect(Math.min(...r.items.map((i) => i.startMs))).toBeGreaterThanOrEqual(at("2026-12-14T15:10:00Z"));
    expect(Math.max(...r.items.map((i) => i.endMs))).toBeLessThanOrEqual(at("2026-12-14T15:20:00Z"));
  });

  it("rejects bad windows and time zones", () => {
    expect(() => generateSchedule(input({ timezone: "Mars/Olympus" }))).toThrow(/time zone/);
    expect(() => generateSchedule(input({ toMs: at("2026-12-14T15:00:00Z") }))).toThrow(/end after/);
    expect(() => generateSchedule(input({ toMs: at("2027-01-14T15:00:00Z") }))).toThrow(/at most/);
  });
});

describe("episodes that can never fit", () => {
  it("warns once per over-long episode and counts it, while the fitting one still airs", () => {
    // The pilot: a 330 s and a 240 s episode against a 260 s program segment. Only the
    // 240 s one ever aired, and nothing said why.
    const r = generateSchedule(input({
      blocks: [block({ minRepeatHours: 0 })],
      candidates: new Map([["western", [ep("long", 330), ep("short", 240)]]]),
    }));
    const aired = new Set(r.items.filter((i) => i.segment === "program").map((i) => i.title));
    expect(aired).toEqual(new Set(["short"]));
    expect(r.stats.skippedTooLong).toBe(1);
    const tooLong = r.warnings.filter((w) => w.includes("never airs"));
    expect(tooLong).toHaveLength(1);
    expect(tooLong[0]).toMatch(/"Western": episode "long" \(series "s1"\) runs 330s, longer than the 260s program segment/);
  });

  it("uses the largest program segment across the clocks that air the collection", () => {
    const long: ProgrammingClock = { id: "k2", name: "Long form", segments: [{ kind: "program", seconds: 600 }], ident: null, transition: null };
    const r = generateSchedule(input({
      blocks: [block({ minRepeatHours: 0 }), block({ id: "b2", clockId: "k2", startTime: "12:00", endTime: "13:00", priority: 5, minRepeatHours: 0 })],
      clocks: new Map([["k1", input().clocks.get("k1")!], ["k2", long]]),
      candidates: new Map([["western", [ep("long", 330), ep("huge", 700)]]]),
    }));
    expect(r.stats.skippedTooLong).toBe(1);
    expect(r.warnings.filter((w) => w.includes("never airs"))[0]).toMatch(/"huge".*700s, longer than the 600s/);
  });

  it("reports nothing when everything fits", () => {
    const r = generateSchedule(input({ blocks: [block({ minRepeatHours: 0 })] }));
    expect(r.stats.skippedTooLong).toBe(0);
    expect(r.warnings.some((w) => w.includes("never airs"))).toBe(false);
  });
});
