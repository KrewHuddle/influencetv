// Which assistant tools an access key can reach (services/aiTools.ts).
process.env.DATABASE_URL ??= "postgresql://apex:apex@127.0.0.1:5433/apex_dev";
process.env.REDIS_URL ??= "redis://127.0.0.1:6380";
process.env.JWT_ACCESS_SECRET ??= "test_access_secret_0123456789";
process.env.JWT_REFRESH_SECRET ??= "test_refresh_secret_0123456789";

import { AI_TOOLS, runAiTool } from "../services/aiTools";

const user = { id: "u", email: "e", role: "super_admin", plan: "free", stripeAccountId: null } as never;
const names = (area: string) => AI_TOOLS.filter((t) => t.area === area).map((t) => t.name);

it("names are unique", () => expect(new Set(AI_TOOLS.map((t) => t.name)).size).toBe(AI_TOOLS.length));

it("scheduling keys, the default, keep only the original scheduling tools", () => {
  expect(names("schedule").sort()).toEqual([
    "auto_fill", "copy_day", "find_gaps", "get_schedule", "list_channels", "list_videos", "now_playing", "platform_status",
    "remove_slot", "repeat_slot", "schedule_ad_break", "schedule_live_show", "schedule_program", "take_break_now",
  ]);
});

it("a tool outside the key's areas doesn't run", async () => {
  expect(await runAiTool(user, "mcp", ["schedule", "ads"], "release_video", {})).toEqual({ ok: false, result: { error: "Unknown tool: release_video" } });
});

it("no ads tool can send an invoice or turn a deal on", () => {
  expect(names("ads").filter((n) => /send|activate|turn|charge/.test(n))).toEqual([]);
  expect(names("ads").filter((n) => !/^(draft_|add_advertiser$|ad_sales_overview$)/.test(n))).toEqual([]);
});
