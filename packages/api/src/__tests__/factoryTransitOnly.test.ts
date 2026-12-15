// Micro-series are for the Transit TV app only, and a collection going there
// must have a Transit category; otherwise the app (which lists shows by
// category) never shows the series. Covers the destination rules, the
// collection validation and publish's refusal, all without a database: the
// publish check runs against a fake transaction client.
process.env.DATABASE_URL ??= "postgresql://apex:apex@127.0.0.1:5433/apex_dev";
process.env.REDIS_URL ??= "redis://127.0.0.1:6380";
process.env.JWT_ACCESS_SECRET ??= "test_access_secret_0123456789";
process.env.JWT_REFRESH_SECRET ??= "test_refresh_secret_0123456789";
process.env.DO_SPACES_UPLOADS_BUCKET ??= "test-uploads";

import type { PoolClient } from "pg";

// Importing the router would otherwise open Redis (auth middleware, sockets,
// the BullMQ queues) and the pg pool; none of that is used here.
jest.mock("../config/redis", () => ({ redisClient: { on: jest.fn(), get: jest.fn(), set: jest.fn(), del: jest.fn() } }));
jest.mock("../config/queue", () => ({ enqueuePublish: jest.fn(), enqueueTranscode: jest.fn() }));
jest.mock("../sockets", () => ({ getIo: () => null, rooms: {} }));
jest.mock("../middleware/auth", () => ({ authenticate: (_req: unknown, _res: unknown, next: () => void) => next() }));
jest.mock("../config/database", () => ({ query: jest.fn(), transaction: jest.fn() }));
jest.mock("../config/storage", () => ({ buckets: { uploads: "test-uploads" } }));
jest.mock("../services/factory/copyright", () => ({
  ...jest.requireActual("../services/factory/copyright"),
  assertPublishable: jest.fn(async () => undefined),
}));

import { transaction } from "../config/database";
import { AppError } from "../middleware/errorHandler";
import { assertTransitCategory, collectionSchema } from "../routes/factoryProgramming";
import { DestinationError, TRANSIT_CATEGORY_REQUIRED, resolveDestinations } from "../services/factory/distribution";
import { PublishError, publishEpisode } from "../services/factory/publish";

type Row = Record<string, unknown>;
interface Sent { sql: string; params: unknown[] }

const EPISODE = "33333333-3333-4333-8333-333333333333";
const SERIES = "44444444-4444-4444-8444-444444444444";
const COLLECTION = "22222222-2222-4222-8222-222222222222";
const USER = "55555555-5555-4555-8555-555555555555";

/** An approved, rendered episode in an active collection; `transit_category` as given. */
function episodeRow(transit_category: string | null, extra: Row = {}): Row {
  return {
    id: EPISODE, title: "Ep 1", synopsis: null, hook: null, episode_number: 1, status: "approved", approved_render_id: "r1",
    series_id: SERIES, series_title: "Duck and Cover", logline: null, asset_id: "a1", show_id: null, collection_id: COLLECTION,
    series_destinations: null, collection_name: "Influence QuickPlay", collection_slug: "influence-quickplay", collection_status: "active",
    max_rating: "PG", destinations: ["transit_app"], transit_category, collection_channel: null,
    render_status: "completed", output_file_id: "f1", ...extra,
  };
}

/** Runs publishEpisode against a fake client; records every statement sent. */
async function publishWith(row: Row, opts: { destinations?: string[] } = {}): Promise<{ sent: Sent[]; error: unknown }> {
  const sent: Sent[] = [];
  const client = {
    query: async (sql: string, params: unknown[] = []) => {
      sent.push({ sql, params });
      if (sql.includes("FROM micro_episodes e")) return { rows: [row], rowCount: 1 };
      if (sql.includes("FROM videos WHERE factory_episode_id")) return { rows: [], rowCount: 0 };
      if (sql.includes("FROM channels WHERE slug")) return { rows: [{ id: "ch1" }], rowCount: 1 };
      if (sql.includes("INSERT INTO shows")) return { rows: [{ id: "show1" }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    },
  } as unknown as PoolClient;
  (transaction as jest.Mock).mockImplementation(async (fn: (c: PoolClient) => Promise<unknown>) => fn(client));
  let error: unknown = null;
  try {
    await publishEpisode(EPISODE, USER, { territory: "US", ...opts });
  } catch (e) {
    error = e;
  }
  return { sent, error };
}

describe("micro-series are Transit-only", () => {
  it("a collection may air on the Transit TV app and nowhere else", () => {
    expect(collectionSchema.safeParse({ name: "QuickPlay", slug: "quickplay", destinations: ["transit_app"], transit_category: "drama" }).success).toBe(true);
    for (const bad of [["linear"], ["influence_tv"], ["transit_app", "linear"], []]) {
      const r = collectionSchema.safeParse({ name: "QuickPlay", slug: "quickplay", destinations: bad, transit_category: "drama" });
      expect(r.success).toBe(false);
    }
    expect(collectionSchema.partial().safeParse({ destinations: ["influence_tv"] }).success).toBe(false);
  });

  it("resolveDestinations refuses Influence TV and linear even when a stale collection row lists them", () => {
    expect(resolveDestinations(null, ["transit_app"])).toEqual(["transit_app"]);
    // A row written before migration 051 reads as Transit-only.
    expect(resolveDestinations(null, ["transit_app", "linear", "influence_tv"])).toEqual(["transit_app"]);
    expect(() => resolveDestinations(null, ["linear"])).toThrow(DestinationError);
    for (const chosen of [["linear"], ["influence_tv"], ["transit_app", "linear"]]) {
      try {
        resolveDestinations(chosen, ["transit_app", "linear", "influence_tv"]);
        throw new Error("expected a DestinationError");
      } catch (e) {
        expect(e).toBeInstanceOf(DestinationError);
        expect((e as DestinationError).code).toBe("DESTINATION_NOT_ALLOWED");
        expect((e as DestinationError).message).toMatch(/only in the Transit TV app/);
      }
    }
  });
});

describe("a Transit TV collection needs a category", () => {
  const code = (fn: () => void): string | undefined => {
    try { fn(); } catch (e) { return (e as AppError).code; }
    return undefined;
  };

  it("create: 422 TRANSIT_CATEGORY_REQUIRED without one (destinations default to the app)", () => {
    expect(code(() => assertTransitCategory({ destinations: ["transit_app"] }))).toBe(TRANSIT_CATEGORY_REQUIRED);
    expect(code(() => assertTransitCategory({}))).toBe(TRANSIT_CATEGORY_REQUIRED);
    expect(code(() => assertTransitCategory({ transit_category: null }))).toBe(TRANSIT_CATEGORY_REQUIRED);
    expect(code(() => assertTransitCategory({ destinations: ["transit_app"], transit_category: "drama" }))).toBeUndefined();
    try {
      assertTransitCategory({});
    } catch (e) {
      expect(e).toBeInstanceOf(AppError);
      expect((e as AppError).statusCode).toBe(422);
    }
  });

  it("patch: keeps the stored category, refuses clearing it or leaving a category-less collection without one", () => {
    const withCategory = { destinations: ["transit_app"], transit_category: "faith" };
    const without = { destinations: ["transit_app"], transit_category: null };
    expect(code(() => assertTransitCategory({ name: "Renamed" } as Row, withCategory))).toBeUndefined();
    expect(code(() => assertTransitCategory({ transit_category: null }, withCategory))).toBe(TRANSIT_CATEGORY_REQUIRED);
    expect(code(() => assertTransitCategory({ name: "Renamed" } as Row, without))).toBe(TRANSIT_CATEGORY_REQUIRED);
    expect(code(() => assertTransitCategory({ transit_category: "drama" }, without))).toBeUndefined();
  });
});

describe("publish refuses a series whose collection has no Transit category", () => {
  it("throws 422 TRANSIT_CATEGORY_REQUIRED before writing anything", async () => {
    const { sent, error } = await publishWith(episodeRow(null));
    expect(error).toBeInstanceOf(PublishError);
    expect((error as PublishError).status).toBe(422);
    expect((error as PublishError).code).toBe(TRANSIT_CATEGORY_REQUIRED);
    expect((error as PublishError).extra).toEqual({ collectionId: COLLECTION });
    // No show, video or series row was touched: nothing hidden was created.
    expect(sent.filter((q) => /^\s*(INSERT|UPDATE)/i.test(q.sql))).toEqual([]);
  });

  it("goes ahead with a category, creating a published show in that category", async () => {
    const { sent, error } = await publishWith(episodeRow("drama"));
    expect(error).toBeNull();
    const show = sent.find((q) => q.sql.includes("INSERT INTO shows"))!;
    expect(show).toBeDefined();
    // (channel_id, title, slug, description, genre, status, transit_category, …)
    expect(show.params[5]).toBe("published");
    expect(show.params[6]).toBe("drama");
    expect(sent.find((q) => q.sql.includes("INSERT INTO videos"))).toBeDefined();
  });

  it("refuses a choice of linear or Influence TV at publish time", async () => {
    const { sent, error } = await publishWith(episodeRow("drama"), { destinations: ["linear"] });
    expect(error).toBeInstanceOf(PublishError);
    expect((error as PublishError).code).toBe("DESTINATION_NOT_ALLOWED");
    expect(sent.filter((q) => /^\s*(INSERT|UPDATE)/i.test(q.sql))).toEqual([]);
  });
});
