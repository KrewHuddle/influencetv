// Importing the factory services loads config/env, which exits the process when
// required variables are missing (as in CI). These tests never connect; give
// the config harmless local defaults, as the transit tests do.
process.env.DATABASE_URL ??= "postgresql://apex:apex@127.0.0.1:5433/apex_dev";
process.env.REDIS_URL ??= "redis://127.0.0.1:6380";
process.env.JWT_ACCESS_SECRET ??= "test_access_secret_0123456789";
process.env.JWT_REFRESH_SECRET ??= "test_refresh_secret_0123456789";

import { mkdtemp, rm } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { EdlError, cuesForClips, normalizeClips, toSrt, toVtt } from "../services/factory/edl";
import { HEURISTIC_PLANNER_VERSION, buildPlanPrompt, cutPoints, episodeCeiling, hashInput, heuristicPlan, sanitizePlan, type EpisodePlan } from "../services/factory/storyPlan";
import { buildRenderPlan, type BrandingSnapshot } from "../services/factory/render";

describe("EDL normalization", () => {
  it("clamps clips to the source and totals them", () => {
    const r = normalizeClips([{ start: 10, end: 20 }, { start: 95, end: 200, label: "end" }], 100);
    expect(r.clips).toEqual([{ start: 10, end: 20 }, { start: 95, end: 100, label: "end" }]);
    expect(r.total).toBe(15);
  });
  it("rejects clips past the end, too short, or reversed", () => {
    expect(() => normalizeClips([{ start: 120, end: 130 }], 100)).toThrow(EdlError);
    expect(() => normalizeClips([{ start: 10, end: 10.2 }], 100)).toThrow(/half a second/);
    expect(() => normalizeClips([{ start: 30, end: 10 }], 100)).toThrow(EdlError);
    expect(() => normalizeClips([], 100)).toThrow(EdlError);
  });
  it("caps an episode at one hour", () => {
    expect(() => normalizeClips([{ start: 0, end: 3700 }], 4000)).toThrow(/one hour/);
  });
});

describe("captions on the edited timeline", () => {
  const segs = [
    { idx: 0, start: 0, end: 4, text: "Hello there." },
    { idx: 1, start: 9, end: 12, text: "Crosses the cut." },
    { idx: 2, start: 30, end: 33, text: "<i>Second</i> clip --> line" },
  ];
  it("trims segments to clips, shifts by intro and clip position", () => {
    const cues = cuesForClips(segs, [{ start: 0, end: 10 }, { start: 29, end: 40 }], 3);
    expect(cues).toEqual([
      { start: 3, end: 7, text: "Hello there." },
      { start: 12, end: 13, text: "Crosses the cut." },
      { start: 14, end: 17, text: "<i>Second</i> clip --> line" },
    ]);
  });
  it("writes valid SRT and VTT and strips markup", () => {
    const cues = cuesForClips(segs, [{ start: 29, end: 40 }], 3725.5);
    const srt = toSrt(cues);
    expect(srt).toBe("1\n01:02:06,500 --> 01:02:09,500\nSecond clip → line\n");
    expect(toVtt(cues)).toBe("WEBVTT\n\n01:02:06.500 --> 01:02:09.500\nSecond clip → line\n");
  });
});

describe("episode planning", () => {
  const scenes = [0, 50, 118, 125, 240, 300, 410, 480].map((s, i, a) => ({ idx: i, start: s, end: a[i + 1] ?? 555, cutScore: 10 }));
  const silences = [{ start: 117, end: 120 }, { start: 361, end: 363 }];
  const points = cutPoints(scenes, silences, 555);

  it("merges scene cuts with nearby pauses", () => {
    expect(points.find((p) => p.t === 118)?.kind).toBe("both");
    expect(points.find((p) => p.t === 362)?.kind).toBe("silence");
    expect(points[0]).toEqual({ t: 0, kind: "edge" });
    expect(points[points.length - 1]).toEqual({ t: 555, kind: "edge" });
  });
  it("covers the whole source with contiguous episodes near the target", () => {
    const plan = heuristicPlan(points, 555, 120);
    expect(plan.episodes[0].start).toBe(0);
    expect(plan.episodes[plan.episodes.length - 1].end).toBe(555);
    for (let i = 1; i < plan.episodes.length; i++) expect(plan.episodes[i].start).toBe(plan.episodes[i - 1].end);
    expect(plan.episodes[0].end).toBe(118); // prefers the cut inside a pause
    for (const e of plan.episodes) expect(e.end - e.start).toBeGreaterThanOrEqual(120 * 0.5);
  });
  it("never runs an episode past the target plus 5%, cutting at an earlier scene instead", () => {
    // The pilot: a 555 s film planned at 260 s. Scene cuts at 100, 200 and 330 used to
    // yield a 330 s first episode, longer than the 260 s program segment it aired in.
    const pilotScenes = [0, 100, 200, 330].map((s, i, a) => ({ idx: i, start: s, end: a[i + 1] ?? 555, cutScore: 10 }));
    const pts = cutPoints(pilotScenes, [], 555);
    const ceiling = episodeCeiling(260);
    expect(ceiling).toBe(273);
    const plan = heuristicPlan(pts, 555, 260);
    expect(plan.episodes.map((e) => [e.start, e.end])).toEqual([[0, 200], [200, 330], [330, 555]]);
    for (const e of plan.episodes) expect(e.end - e.start).toBeLessThanOrEqual(ceiling);
    for (let i = 1; i < plan.episodes.length; i++) expect(plan.episodes[i].start).toBe(plan.episodes[i - 1].end);
    expect(plan.episodes[plan.episodes.length - 1].end).toBe(555);
  });
  it("falls back to the nearest earlier cut, then a hard cut, when no cut sits inside the window", () => {
    const pts = cutPoints([{ idx: 0, start: 0, end: 100, cutScore: 10 }, { idx: 1, start: 100, end: 600, cutScore: 10 }], [], 600);
    const plan = heuristicPlan(pts, 600, 260);
    expect(plan.episodes[0]).toMatchObject({ start: 0, end: 100 });
    for (const e of plan.episodes) expect(e.end - e.start).toBeLessThanOrEqual(episodeCeiling(260));
    expect(plan.episodes[plan.episodes.length - 1].end).toBe(600);
  });
  it("states the ceiling in the AI prompt", () => {
    const prompt = buildPlanPrompt({ title: "T", year: null, duration: 555, target: 260, points, segments: [] });
    expect(prompt).toContain("Target episode length: 260 seconds");
    expect(prompt).toContain("Maximum episode length: 273 seconds");
  });
  it("keeps a short source as one episode", () => {
    expect(heuristicPlan(cutPoints([], [], 90), 90, 120).episodes).toHaveLength(1);
  });
  it("changes the heuristic cache key when the planner version changes", () => {
    // The route hashes the version in front of the input: a saved plan from an
    // older algorithm must not be served for the same cut points and target.
    const input = JSON.stringify(cutPoints([{ idx: 0, start: 0, end: 30, cutScore: 10 }, { idx: 1, start: 30, end: 60, cutScore: 10 }], [], 60));
    const key = (v: number) => hashInput(`heuristic-v${v}`, input, "260");
    expect(HEURISTIC_PLANNER_VERSION).toBeGreaterThanOrEqual(2);
    expect(key(HEURISTIC_PLANNER_VERSION)).not.toBe(key(HEURISTIC_PLANNER_VERSION - 1));
    expect(key(HEURISTIC_PLANNER_VERSION)).toBe(key(HEURISTIC_PLANNER_VERSION));
    expect(key(HEURISTIC_PLANNER_VERSION)).not.toBe(hashInput(input, "260"));
  });
  it("sanitizes AI boundaries: snaps, orders, removes overlap and junk", () => {
    const ai: EpisodePlan = {
      seriesTitle: "S", logline: null, contentNotes: [],
      episodes: [
        { title: "Two", synopsis: null, hook: null, start: 116, end: 245 },
        { title: "One", synopsis: null, hook: null, start: -5, end: 121 },
        { title: "Tiny", synopsis: null, hook: null, start: 300, end: 305 },
        { title: "", synopsis: null, hook: null, start: 360, end: 9999 },
        { title: "NaN", synopsis: null, hook: null, start: NaN, end: 10 },
      ],
    };
    const out = sanitizePlan(ai, points, 555, 120);
    expect(out.episodes.map((e) => [e.title, e.start, e.end])).toEqual([
      ["One", 0, 118],
      ["Two", 118, 240],
      ["Part 3", 362, 555],
    ]);
  });
});

describe("render plan", () => {
  const branding: BrandingSnapshot = {
    name: "T", intro_text: "Influence TV", outro_text: null, intro_seconds: 3, outro_seconds: 0,
    background_color: "#0b0f1a", text_color: "#ffffff", output_width: 1280, output_height: 720,
    burn_captions: true, normalize_audio: true,
  };
  let dir: string;
  beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), "factory-render-")); });
  afterAll(async () => { await rm(dir, { recursive: true, force: true }); });

  it("builds one input per clip, a branded card and a concat, and warns about missing filters", async () => {
    const plan = await buildRenderPlan({
      source: "/media/in.mp4", hasAudio: true, clips: [{ start: 0, end: 20 }, { start: 31.7, end: 60 }], branding,
      caps: { drawtext: false, subtitles: false, scdet: true, silencedetect: true, loudnorm: true },
      workDir: dir, jobId: "7be22fd8-8878-49bf-9cec-a10cf35a6e0b", introText: "Hello", outroText: null, srtPath: "/tmp/x.srt", output: join(dir, "o.mp4"),
    });
    expect(plan.totalSeconds).toBeCloseTo(51.3, 3);
    expect(plan.args.filter((a) => a === "/media/in.mp4")).toHaveLength(2);
    const graph = plan.args[plan.args.indexOf("-filter_complex") + 1];
    expect(graph).toMatch(/concat=n=3:v=1:a=1/);
    expect(graph).toMatch(/loudnorm/);
    expect(graph).not.toMatch(/drawtext|subtitles=/);
    expect(plan.warnings.join(" ")).toMatch(/drawtext/);
    expect(plan.warnings.join(" ")).toMatch(/caption/i);
    expect(plan.args[plan.args.length - 1]).toBe(join(dir, "o.mp4"));
  });
  it("refuses a job id that could escape the work directory", async () => {
    await expect(buildRenderPlan({
      source: "/m.mp4", hasAudio: false, clips: [{ start: 0, end: 5 }], branding,
      caps: { drawtext: true, subtitles: true, scdet: true, silencedetect: true, loudnorm: true },
      workDir: dir, jobId: "../../etc/x", introText: "Hi", outroText: null, srtPath: null, output: join(dir, "o.mp4"),
    })).rejects.toThrow(/Invalid job id/);
  });
});
