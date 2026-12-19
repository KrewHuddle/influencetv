import { query } from "../config/database";
import { redisClient } from "../config/redis";

// Push notifications to the phone apps through Expo's push service.
// https://docs.expo.dev/push-notifications/sending-notifications/

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const BATCH = 100;

export type PushTopic = "live" | "episodes";
/** Which phone app: the Influence TV app or Transit TV. */
export type PushApp = "influence" | "transit";

interface PushMessage {
  title: string;
  body: string;
  /** Read by the app to open the right screen, e.g. { path: "/live/influence-tv" }. */
  data?: Record<string, string>;
}

export const isExpoToken = (t: string) => /^Expo(nent)?PushToken\[[A-Za-z0-9_-]{10,200}\]$/.test(t);

/** Send to every device that wants this topic. Never throws. */
export async function pushToAll(topic: PushTopic, msg: PushMessage, app: PushApp = "influence"): Promise<number> {
  try {
    const column = topic === "live" ? "notify_live" : "notify_episodes";
    const { rows } = await query<{ token: string }>(`SELECT token FROM push_tokens WHERE ${column} AND app = $1`, [app]);
    let sent = 0;
    for (let i = 0; i < rows.length; i += BATCH) {
      const tokens = rows.slice(i, i + BATCH).map((r) => r.token);
      sent += await sendBatch(tokens, msg);
    }
    return sent;
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error("[push] send failed:", (err as Error).message);
    return 0;
  }
}

/**
 * At most one push per key in `seconds` (e.g. a channel that goes live,
 * drops and reconnects should not notify everyone three times).
 */
export async function pushOnce(key: string, seconds: number, topic: PushTopic, msg: PushMessage, app: PushApp = "influence"): Promise<void> {
  const first = await redisClient.set(`push:once:${key}`, "1", "EX", seconds, "NX").catch(() => "OK");
  if (first === "OK") await pushToAll(topic, msg, app);
}

async function sendBatch(tokens: string[], msg: PushMessage): Promise<number> {
  const res = await fetch(EXPO_PUSH_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(
      tokens.map((to) => ({ to, title: msg.title, body: msg.body, data: msg.data ?? {}, sound: "default" }))
    ),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Expo push HTTP ${res.status}`);
  const body = (await res.json()) as { data?: { status: string; details?: { error?: string } }[] };
  const tickets = body.data ?? [];
  // Uninstalled apps: forget their tokens.
  const gone = tokens.filter((_, i) => tickets[i]?.details?.error === "DeviceNotRegistered");
  if (gone.length) await query("DELETE FROM push_tokens WHERE token = ANY($1)", [gone]);
  return tickets.filter((t) => t.status === "ok").length;
}

/** "New episode" pushes for ready videos just filed into a published show. */
export async function pushNewEpisodes(showId: string, videoIds: string[]): Promise<void> {
  if (!videoIds.length) return;
  const { rows } = await query<{ id: string; title: string; show_title: string; slug: string; on_transit: boolean }>(
    `SELECT v.id, v.title, s.title AS show_title, s.slug, (s.transit_category IS NOT NULL) AS on_transit
       FROM videos v JOIN shows s ON s.id = v.show_id
      WHERE s.id = $1 AND s.status = 'published' AND v.status = 'ready' AND v.id = ANY($2)
      ORDER BY v.episode_number NULLS LAST`,
    [showId, videoIds]
  );
  if (!rows.length) return;
  const first = rows[0];
  const body = rows.length === 1 ? first.title : `${rows.length} new episodes, starting with "${first.title}"`;
  const msg = { title: `New on ${first.show_title}`, body, data: { path: `/show/${first.slug}` } };
  // One push per video, ever, per app. Shows on Transit TV also alert the Transit TV app.
  await pushOnce(`episode:${first.id}`, 30 * 86400, "episodes", msg, "influence");
  if (first.on_transit) await pushOnce(`transit-episode:${first.id}`, 30 * 86400, "episodes", msg, "transit");
}

/** Push to the phones signed in as these users (e.g. a seller's followers). Never throws. */
export async function pushToUsers(userIds: string[], msg: PushMessage, app: PushApp = "influence"): Promise<number> {
  if (!userIds.length) return 0;
  try {
    const { rows } = await query<{ token: string }>(
      "SELECT token FROM push_tokens WHERE user_id = ANY($1::uuid[]) AND app = $2",
      [userIds, app]
    );
    let sent = 0;
    for (let i = 0; i < rows.length; i += BATCH) sent += await sendBatch(rows.slice(i, i + BATCH).map((r) => r.token), msg);
    return sent;
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error("[push] user send failed:", (err as Error).message);
    return 0;
  }
}
