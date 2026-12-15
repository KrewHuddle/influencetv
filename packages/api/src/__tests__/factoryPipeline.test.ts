// The batch pipeline's step machine (services/factory/pipeline.ts: advance())
// against fake deps: no database, no queues. Covers the walk through every
// step, waiting on downloads / analyses / renders, parking on rights without
// ever approving them, and the failure paths.
process.env.DATABASE_URL ??= "postgresql://apex:apex@127.0.0.1:5433/apex_dev";
process.env.REDIS_URL ??= "redis://127.0.0.1:6380";
process.env.JWT_ACCESS_SECRET ??= "test_access_secret_0123456789";
process.env.JWT_REFRESH_SECRET ??= "test_refresh_secret_0123456789";

jest.mock("../config/redis", () => ({ redisClient: { on: jest.fn(), get: jest.fn(), set: jest.fn(), del: jest.fn() }, bullConnection: {} }));
jest.mock("../config/queue", () => ({ enqueueAnalysis: jest.fn(), enqueuePipelineTick: jest.fn(), enqueueRender: jest.fn(), enqueuePublish: jest.fn() }));
jest.mock("../config/database", () => ({ query: jest.fn(), transaction: jest.fn() }));
jest.mock("../config/storage", () => ({ buckets: { uploads: "test-uploads" } }));
jest.mock("../sockets", () => ({ getIo: () => null, rooms: {} }));

import { DEFAULT_PIPELINE_OPTIONS, advance, type Deps, type PipelineRun } from "../services/factory/pipeline";
import { pipelineOptionsSchema, startRunsSchema } from "../routes/factoryPipeline";

const ASSET = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER = "55555555-5555-4555-8555-555555555555";

function run(over: Partial<PipelineRun> = {}): PipelineRun {
  return {
    id: "run-1", asset_id: ASSET, status: "running", step: "acquire", options: { ...DEFAULT_PIPELINE_OPTIONS, collectionId: "col-1" },
    analysis_id: null, plan_id: null, series_id: null, log: [], error: null, ticks: 0, created_by: USER, ...over,
  };
}

/** Deps for a happy path; override what a test needs. Every call is recorded. */
function deps(over: Partial<Deps> = {}): Deps & { calls: string[] } {
  const calls: string[] = [];
  const rec = <T,>(name: string, v: T) => { calls.push(name); return Promise.resolve(v); };
  return {
    calls,
    originalFile: () => rec("originalFile", { id: "file-1", duration: 7000 }),
    acquisition: () => rec("acquisition", { status: "downloading", error: null }),
    rightsStatus: () => rec("rightsStatus", "approved_public_domain"),
    productionBlockers: () => rec("productionBlockers", []),
    completedAnalysis: () => rec("completedAnalysis", null),
    startAnalysis: () => rec("startAnalysis", "an-1"),
    analysisStatus: () => rec("analysisStatus", { status: "completed", error: null }),
    createPlan: () => rec("createPlan", { id: "plan-1", provider: "heuristic", episodes: 12, fallbackReason: "No transcript" }),
    createSeries: () => rec("createSeries", "series-1"),
    collectionActive: () => rec("collectionActive", true),
    renderAll: () => rec("renderAll", { queued: 12, skipped: [] }),
    episodeStates: () => rec("episodeStates", { total: 12, approved: 0, rendered: 0, live: 0, failed: [] }),
    approveAll: () => rec("approveAll", { approved: 12, skipped: [], seriesApproved: true }),
    publishAll: () => rec("publishAll", { published: 12, errors: [] }),
    ...over,
  };
}

describe("pipeline step machine", () => {
  it("waits for the download, then moves to analysis once the file exists", async () => {
    const d = deps({ originalFile: async () => null });
    const waiting = await advance(run(), d);
    expect(waiting).toMatchObject({ status: "running", step: "acquire" });
    expect(waiting.again).toBeGreaterThan(0);

    const ready = await advance(run(), deps());
    expect(ready).toMatchObject({ status: "running", step: "analyze", again: 0 });
  });

  it("fails when the download failed or was never queued", async () => {
    expect(await advance(run(), deps({ originalFile: async () => null, acquisition: async () => ({ status: "failed", error: "404" }) })))
      .toMatchObject({ status: "failed", step: "acquire", error: expect.stringContaining("404") });
    expect(await advance(run(), deps({ originalFile: async () => null, acquisition: async () => null })))
      .toMatchObject({ status: "failed", step: "acquire" });
  });

  it("starts an analysis with the run's options, reuses a completed one, and polls until done", async () => {
    const start = jest.fn(async () => "an-9");
    const r = await advance(run({ step: "analyze" }), deps({ startAnalysis: start }));
    expect(r).toMatchObject({ status: "running", step: "analyze", patch: { analysis_id: "an-9" } });
    expect(start).toHaveBeenCalledWith(ASSET, "file-1", expect.objectContaining({ transcribe: false, sceneThreshold: 10 }), USER);

    const reused = await advance(run({ step: "analyze" }), deps({ completedAnalysis: async () => "an-old" }));
    expect(reused).toMatchObject({ step: "plan", patch: { analysis_id: "an-old" } });

    const polling = await advance(run({ step: "analyze", analysis_id: "an-9" }), deps({ analysisStatus: async () => ({ status: "running", error: null }) }));
    expect(polling).toMatchObject({ status: "running", step: "analyze" });
    expect(polling.again).toBeGreaterThan(0);

    const done = await advance(run({ step: "analyze", analysis_id: "an-9" }), deps());
    expect(done).toMatchObject({ step: "plan", again: 0 });

    const failed = await advance(run({ step: "analyze", analysis_id: "an-9" }), deps({ analysisStatus: async () => ({ status: "failed", error: "ffprobe died" }) }));
    expect(failed).toMatchObject({ status: "failed", error: expect.stringContaining("ffprobe died") });
  });

  it("plans with the run's planner and target, then creates the series in the collection", async () => {
    const plan = jest.fn(async () => ({ id: "plan-7", provider: "heuristic", episodes: 30, fallbackReason: null }));
    const planned = await advance(run({ step: "plan", analysis_id: "an-1", options: { ...DEFAULT_PIPELINE_OPTIONS, targetEpisodeSeconds: 200, planner: "heuristic" } }), deps({ createPlan: plan }));
    expect(planned).toMatchObject({ step: "series", patch: { plan_id: "plan-7" } });
    expect(plan).toHaveBeenCalledWith("an-1", expect.objectContaining({ targetEpisodeSeconds: 200, planner: "heuristic" }), USER);

    const empty = await advance(run({ step: "plan", analysis_id: "an-1" }), deps({ createPlan: async () => ({ id: "p", provider: "heuristic", episodes: 0, fallbackReason: null }) }));
    expect(empty.status).toBe("failed");

    const series = await advance(run({ step: "series", plan_id: "plan-7" }), deps());
    expect(series).toMatchObject({ step: "render", patch: { series_id: "series-1" } });

    const archived = await advance(run({ step: "series", plan_id: "plan-7" }), deps({ collectionActive: async () => false }));
    expect(archived).toMatchObject({ status: "failed", error: expect.stringMatching(/collection/) });
  });

  it("parks in waiting_rights before rendering when rights are not approved, and never approves them", async () => {
    const d = deps({ rightsStatus: async () => "pending_review", productionBlockers: async () => ["Rights status is pending_review"] });
    const r = await advance(run({ step: "render", series_id: "series-1" }), d);
    expect(r).toMatchObject({ status: "waiting_rights", step: "render" });
    expect(r.again).toBeUndefined();
    expect(d.calls).not.toContain("renderAll");
    expect(d.calls).not.toContain("approveAll");
  });

  it("ends the run when rights are rejected, at any step", async () => {
    for (const step of ["acquire", "analyze", "render", "publish"] as const) {
      const r = await advance(run({ step, analysis_id: "an-1", series_id: "series-1" }), deps({ rightsStatus: async () => "rejected" }));
      expect(r).toMatchObject({ status: "failed", step });
    }
  });

  it("queues renders once, polls while they run, and moves on when every episode is rendered", async () => {
    const render = jest.fn(async () => ({ queued: 12, skipped: [] }));
    const queued = await advance(run({ step: "render", series_id: "series-1" }), deps({ renderAll: render }));
    expect(queued).toMatchObject({ status: "running", step: "render", log: expect.stringContaining("12") });
    expect(render).toHaveBeenCalledTimes(1);

    const d = deps({ episodeStates: async () => ({ total: 12, approved: 0, rendered: 4, live: 8, failed: [] }) });
    const polling = await advance(run({ step: "render", series_id: "series-1" }), d);
    expect(polling).toMatchObject({ status: "running", step: "render" });
    expect(d.calls).not.toContain("renderAll");

    const done = await advance(run({ step: "render", series_id: "series-1" }), deps({ episodeStates: async () => ({ total: 12, approved: 0, rendered: 12, live: 0, failed: [] }) }));
    expect(done).toMatchObject({ step: "approve", again: 0 });

    const failed = await advance(run({ step: "render", series_id: "series-1" }), deps({ episodeStates: async () => ({ total: 12, approved: 0, rendered: 11, live: 0, failed: [{ episodeNumber: 3, error: "ffmpeg exited 1" }] }) }));
    expect(failed).toMatchObject({ status: "failed", error: expect.stringContaining("#3 ffmpeg exited 1") });
  });

  it("stops after rendering when reviewBeforeApproval is set", async () => {
    const d = deps({ episodeStates: async () => ({ total: 5, approved: 0, rendered: 5, live: 0, failed: [] }) });
    const r = await advance(run({ step: "render", series_id: "series-1", options: { ...DEFAULT_PIPELINE_OPTIONS, reviewBeforeApproval: true } }), d);
    expect(r).toMatchObject({ status: "done", step: "done" });
    expect(d.calls).not.toContain("approveAll");
  });

  it("approves every episode and the series, else fails with the reasons", async () => {
    expect(await advance(run({ step: "approve", series_id: "series-1" }), deps())).toMatchObject({ step: "publish" });
    const partial = await advance(run({ step: "approve", series_id: "series-1" }), deps({
      approveAll: async () => ({ approved: 11, skipped: [{ code: "RENDER_OUTDATED", reason: "The latest render doesn't match the current edit; render again" }], seriesApproved: false }),
    }));
    expect(partial).toMatchObject({ status: "failed", error: expect.stringContaining("render again") });
    const unapproved = await advance(run({ step: "approve", series_id: "series-1" }), deps({ rightsStatus: async () => "pending_review" }));
    expect(unapproved).toMatchObject({ status: "waiting_rights", step: "approve" });
  });

  it("publishes, waits on a rights block, and fails on any other publish error", async () => {
    expect(await advance(run({ step: "publish", series_id: "series-1" }), deps())).toMatchObject({ status: "done", step: "done", log: expect.stringContaining("12") });
    expect(await advance(run({ step: "publish", series_id: "series-1" }), deps({ publishAll: async () => ({ published: 0, errors: [{ code: "RIGHTS_BLOCKED", message: "Not cleared" }] }) })))
      .toMatchObject({ status: "waiting_rights", step: "publish" });
    expect(await advance(run({ step: "publish", series_id: "series-1" }), deps({ publishAll: async () => ({ published: 0, errors: [{ code: "TRANSIT_CATEGORY_REQUIRED", message: "No category" }] }) })))
      .toMatchObject({ status: "failed", error: expect.stringContaining("TRANSIT_CATEGORY_REQUIRED") });
  });
});

describe("pipeline request schemas", () => {
  it("fills defaults and bounds the target", () => {
    const o = pipelineOptionsSchema.parse({});
    expect(o).toMatchObject({ targetEpisodeSeconds: 240, planner: "auto", transcribe: false, collectionId: null, reviewBeforeApproval: false });
    expect(() => pipelineOptionsSchema.parse({ targetEpisodeSeconds: 10 })).toThrow();
    expect(() => pipelineOptionsSchema.parse({ rating: "X" })).toThrow();
  });
  it("takes up to 50 assets", () => {
    expect(() => startRunsSchema.parse({ assetIds: [] })).toThrow();
    expect(() => startRunsSchema.parse({ assetIds: Array.from({ length: 51 }, () => ASSET) })).toThrow();
    expect(startRunsSchema.parse({ assetIds: [ASSET] }).options.planner).toBe("auto");
  });
});
