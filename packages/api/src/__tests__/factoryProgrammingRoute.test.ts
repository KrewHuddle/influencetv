// Route-level check of the scheduler's candidate loading in
// routes/factoryProgramming.ts, run against a fake pg client: the SQL the
// route sends is inspected and canned rows are returned, so no database is
// needed. The pure scheduler (services/factory/programming.ts) is covered in
// factoryProgramming.test.ts.
process.env.DATABASE_URL ??= "postgresql://apex:apex@127.0.0.1:5433/apex_dev";
process.env.REDIS_URL ??= "redis://127.0.0.1:6380";
process.env.JWT_ACCESS_SECRET ??= "test_access_secret_0123456789";
process.env.JWT_REFRESH_SECRET ??= "test_refresh_secret_0123456789";

import type { PoolClient } from "pg";

// Importing the router would otherwise open Redis (auth middleware, sockets,
// the BullMQ queues) and the pg pool; none of that is used here.
jest.mock("../config/redis", () => ({ redisClient: { on: jest.fn(), get: jest.fn(), set: jest.fn(), del: jest.fn() } }));
jest.mock("../config/queue", () => ({ enqueuePublish: jest.fn(), enqueueTranscode: jest.fn() }));
jest.mock("../sockets", () => ({ getIo: () => null, rooms: {} }));
jest.mock("../middleware/auth", () => ({ authenticate: (_req: unknown, _res: unknown, next: () => void) => next() }));
jest.mock("../config/database", () => ({ query: jest.fn(), transaction: jest.fn() }));
jest.mock("../services/factory/copyright", () => ({
  ...jest.requireActual("../services/factory/copyright"),
  assertPublishable: jest.fn(async () => undefined),
}));

import { loadInputs } from "../routes/factoryProgramming";

type Row = Record<string, unknown>;
interface Sent { sql: string; params: unknown[] }

/** A fake PoolClient that answers each query from `answer` and records what was sent. */
function fakeClient(answer: (sql: string, params: unknown[]) => Row[]): { client: PoolClient; sent: Sent[] } {
  const sent: Sent[] = [];
  const client = {
    query: async (sql: string, params: unknown[] = []) => {
      sent.push({ sql, params });
      const rows = answer(sql, params);
      return { rows, rowCount: rows.length };
    },
  } as unknown as PoolClient;
  return { client, sent };
}

const CHANNEL = "11111111-1111-4111-8111-111111111111";
const COLLECTION = "22222222-2222-4222-8222-222222222222";

function answers(episodeRows: Row[]) {
  return (sql: string): Row[] => {
    if (sql.includes("FROM channels")) return [{ timezone: "America/New_York" }];
    if (sql.includes("FROM programming_blocks")) {
      return [{
        id: "b1", name: "All day", clock_id: "k1", collection_ids: [COLLECTION], days_of_week: [0, 1, 2, 3, 4, 5, 6],
        start_time: "00:00", end_time: "00:00", priority: 0, min_repeat_hours: 24,
      }];
    }
    if (sql.includes("FROM programming_clocks")) {
      return [{ id: "k1", name: "Transit", segments: [{ kind: "program", seconds: 260 }], iv_id: null, iv_title: null, iv_secs: null, iv_ok: false, tv_id: null, tv_title: null, tv_secs: null, tv_ok: false }];
    }
    if (sql.includes("FROM programming_collections")) return [{ id: COLLECTION, name: "Western", ads_allowed: true, max_ad_seconds: 60 }];
    if (sql.includes("FROM micro_series s")) return episodeRows;
    throw new Error(`unexpected query: ${sql}`);
  };
}

const episode = (n: number, series: string, title: string): Row => ({
  video_id: `v-${series}-${n}`, episode_id: `e-${series}-${n}`, series_id: series, series_title: title, title: `${title} ${n}`,
  duration_seconds: 200, collection_id: COLLECTION, asset_id: `a-${series}`,
});

describe("scheduler candidate loading (route)", () => {
  it("asks only for live series: archived ones leave the rotation even though their videos stay published", async () => {
    const { client, sent } = fakeClient(answers([episode(1, "s-live", "Live"), episode(2, "s-live", "Live")]));
    const inputs = await loadInputs(client, CHANNEL, "US");

    const candidateSql = sent.find((q) => q.sql.includes("FROM micro_series s"))!;
    expect(candidateSql).toBeDefined();
    const where = candidateSql.sql.slice(candidateSql.sql.indexOf("WHERE"));
    expect(where).toContain("s.status <> 'archived'");
    // The other gates are still there: published, playable, rated, going to linear.
    expect(where).toContain("'linear' = ANY(COALESCE(s.destinations, pc.destinations, '{}'::text[]))");
    expect(where).toContain("v.status = 'ready'");
    expect(where).toContain("v.rating <= pc.max_rating");
    expect(candidateSql.sql).toContain("e.status = 'approved'");
    expect(candidateSql.params).toEqual([[COLLECTION]]);

    expect(inputs.candidates.get(COLLECTION)?.map((c) => c.episodeId)).toEqual(["e-s-live-1", "e-s-live-2"]);
    expect(inputs.candidates.get(COLLECTION)?.[0]).toMatchObject({ seriesId: "s-live", seriesTitle: "Live", durationSeconds: 200 });
    expect(inputs.excluded).toEqual([]);
  });

  it("reports a collection whose only series is archived as having nothing to air", async () => {
    // The database returns no rows for the collection once its series are all archived.
    const { client } = fakeClient(answers([]));
    const inputs = await loadInputs(client, CHANNEL, "US");
    expect(inputs.candidates.get(COLLECTION)).toBeUndefined();
    expect(inputs.excluded).toEqual([`"Western" has no published, playable episodes yet.`]);
  });

  it("only reads collections that are active and open to linear", async () => {
    const { client, sent } = fakeClient(answers([]));
    await loadInputs(client, CHANNEL, "US");
    const col = sent.find((q) => q.sql.includes("FROM programming_collections"))!;
    expect(col.sql).toContain("status = 'active' AND 'linear' = ANY(destinations)");
  });
});
