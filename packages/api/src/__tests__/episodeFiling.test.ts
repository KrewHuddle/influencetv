// Filing an uploaded video as an episode (services/episodeFiling.ts), run
// against a fake pg client: canned rows in, the SQL sent inspected.
process.env.DATABASE_URL ??= "postgresql://apex:apex@127.0.0.1:5433/apex_dev";
process.env.REDIS_URL ??= "redis://127.0.0.1:6380";
process.env.JWT_ACCESS_SECRET ??= "test_access_secret_0123456789";
process.env.JWT_REFRESH_SECRET ??= "test_refresh_secret_0123456789";

import type { PoolClient } from "pg";
import { fileEpisode, showKeySuffix, showSlugFor } from "../services/episodeFiling";

type Row = Record<string, unknown>;
interface Sent { sql: string; params: unknown[] }

function fakeClient(answer: (sql: string, params: unknown[]) => Row[]) {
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

const USER = { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", role: "creator" };
const VIDEO = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const input = { videoId: VIDEO, showKey: "cineguru:series:123", showTitle: "Real Love with Dre & Mo", category: "drama" as const, seasonNumber: 1, episodeNumber: 3 };

function world(over: { member?: boolean; show?: Row | null; taken?: boolean; owner?: string; channel?: boolean } = {}) {
  return (sql: string): Row[] => {
    if (sql.includes("FROM channels")) return over.channel === false ? [] : [{ id: "chan", member: over.member ?? true }];
    if (sql.includes("FROM videos WHERE id = $1")) return [{ id: VIDEO, creator_id: over.owner ?? USER.id, status: "ready" }];
    if (sql.includes("FROM shows WHERE channel_id")) return over.show ? [over.show] : [];
    if (sql.includes("INSERT INTO shows")) return [{ id: "show-new", slug: showSlugFor(input.showTitle, input.showKey) }];
    if (sql.includes("INSERT INTO show_seasons")) return [{ id: "season-1" }];
    if (sql.includes("episode_number = $3 AND id <> $4")) return over.taken ? [{ id: "other-video" }] : [];
    return [];
  };
}

describe("fileEpisode", () => {
  it("makes the show the first time, published in the Transit TV channel, and files the video", async () => {
    const { client, sent } = fakeClient(world());
    const out = await fileEpisode(client, USER, input);
    expect(out).toMatchObject({ videoId: VIDEO, showId: "show-new", seasonId: "season-1", createdShow: true });
    const insert = sent.find((q) => q.sql.includes("INSERT INTO shows"))!;
    expect(insert.sql).toContain("'published'");
    expect(insert.params).toContain("drama");
    const update = sent.find((q) => q.sql.startsWith("UPDATE videos"))!;
    expect(update.params).toEqual([VIDEO, "show-new", "season-1", 3, "chan"]);
  });

  it("finds the same show again by the uploader's key, whatever the title is now", async () => {
    const { client, sent } = fakeClient(world({ show: { id: "show-1", slug: `old-title${showKeySuffix(input.showKey)}` } }));
    const out = await fileEpisode(client, USER, { ...input, showTitle: "A New Title" });
    expect(out.createdShow).toBe(false);
    expect(out.showId).toBe("show-1");
    expect(sent.some((q) => q.sql.includes("INSERT INTO shows"))).toBe(false);
  });

  it("gives two different series different shows even with the same title", () => {
    expect(showSlugFor("Pilot", "a")).not.toBe(showSlugFor("Pilot", "b"));
    expect(showSlugFor("Dre & Mo!", "a")).toMatch(/^dre-mo-[0-9a-f]{10}$/);
  });

  it("refuses someone outside the Transit TV team", async () => {
    const { client } = fakeClient(world({ member: false }));
    await expect(fileEpisode(client, USER, input)).rejects.toMatchObject({ statusCode: 403 });
  });

  it("refuses a video that is not the caller's", async () => {
    const { client } = fakeClient(world({ owner: "someone-else" }));
    await expect(fileEpisode(client, USER, input)).rejects.toMatchObject({ statusCode: 403 });
  });

  it("refuses a second video for an episode number that is taken, and changes nothing", async () => {
    const { client, sent } = fakeClient(world({ taken: true, show: { id: "show-1", slug: "x" } }));
    await expect(fileEpisode(client, USER, input)).rejects.toMatchObject({ statusCode: 409, code: "EPISODE_TAKEN" });
    expect(sent.some((q) => q.sql.startsWith("UPDATE videos"))).toBe(false);
  });

  it("says so when there is no Transit TV channel", async () => {
    const { client } = fakeClient(world({ channel: false }));
    await expect(fileEpisode(client, USER, input)).rejects.toMatchObject({ statusCode: 422, code: "NO_CHANNEL" });
  });
});
