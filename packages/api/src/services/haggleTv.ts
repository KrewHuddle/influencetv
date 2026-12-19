import { randomBytes } from "crypto";
import { query, transaction } from "../config/database";
import { redisClient } from "../config/redis";
import { logger } from "../config/logger";
import { getIo, rooms } from "../sockets";
import { getChannelAccess, isNetworkStaff } from "../middleware/channelAccess";
import type { AuthUser } from "../types";

/**
 * Haggle TV: the shared network channel any approved seller can go live on,
 * one seller at a time. A seller "takes the stage" (gets a fresh stream key and
 * the camera tools), goes on air from the Go Live studio, and gives the stage
 * back when the show ends or the time runs out.
 */
export const HAGGLE_SLUG = "haggle-tv";
/** A seller who takes the stage has this long to go on air. */
export const SETUP_MINUTES = 15;
export const MAX_MINUTES = 180;
/** Scheduled Haggle TV shows are held for this long around their start. */
export const SHOW_HOLD_MINUTES = 60;

export interface StageSession {
  id: string;
  channel_id: string;
  seller_id: string;
  seller_name: string | null;
  title: string;
  minutes: number;
  status: "setup" | "live" | "ended";
  live_shop_id: string | null;
  created_at: Date;
  went_live_at: Date | null;
  ends_at: Date | null;
}

let cachedId: string | null = null;
export async function haggleChannelId(): Promise<string | null> {
  if (cachedId) return cachedId;
  const { rows } = await query<{ id: string }>("SELECT id FROM channels WHERE slug = $1", [HAGGLE_SLUG]);
  cachedId = rows[0]?.id ?? null;
  return cachedId;
}
export async function isHaggleChannel(channelId: string | null | undefined): Promise<boolean> {
  if (!channelId) return false;
  return (await haggleChannelId()) === channelId;
}

export async function isApprovedSeller(userId: string): Promise<boolean> {
  const { rows } = await query<{ ok: boolean }>(
    "SELECT (seller_status = 'approved') AS ok FROM users WHERE id = $1",
    [userId]
  );
  return Boolean(rows[0]?.ok);
}

const SESSION_COLS = `s.id, s.channel_id, s.seller_id, COALESCE(u.seller_business_name, u.display_name, u.username) AS seller_name,
  s.title, s.minutes, s.status, s.live_shop_id, s.created_at, s.went_live_at, s.ends_at`;

/** Whoever is on the stage now (after clearing turns that ran out). */
export async function currentSession(): Promise<StageSession | null> {
  await expireSessions();
  const channelId = await haggleChannelId();
  if (!channelId) return null;
  const { rows } = await query<StageSession>(
    `SELECT ${SESSION_COLS} FROM haggle_tv_sessions s JOIN users u ON u.id = s.seller_id
      WHERE s.channel_id = $1 AND s.status IN ('setup','live') LIMIT 1`,
    [channelId]
  );
  return rows[0] ?? null;
}

/** The stage session this user holds right now, if any. */
export async function sessionHeldBy(userId: string): Promise<StageSession | null> {
  const s = await currentSession();
  return s && s.seller_id === userId ? s : null;
}

const newKey = () => randomBytes(24).toString("hex");

/**
 * Another seller's scheduled Haggle TV show that would start inside
 * [from, to), if any.
 */
export async function showInWindow(
  sellerId: string,
  from: Date,
  to: Date
): Promise<{ title: string; starts_at: Date; seller_name: string | null } | null> {
  const channelId = await haggleChannelId();
  if (!channelId) return null;
  const { rows } = await query<{ title: string; starts_at: Date; seller_name: string | null }>(
    `SELECT l.title, l.starts_at, COALESCE(u.seller_business_name, u.display_name, u.username) AS seller_name
       FROM live_shops l JOIN users u ON u.id = l.host_id
      WHERE l.channel_id = $1 AND l.host_id <> $2 AND l.status = 'scheduled'
        AND l.starts_at < $4 AND l.starts_at + ($5 || ' minutes')::interval > $3
      ORDER BY l.starts_at LIMIT 1`,
    [channelId, sellerId, from, to, String(SHOW_HOLD_MINUTES)]
  );
  return rows[0] ?? null;
}

export class StageBusy extends Error {
  constructor(public readonly holder: StageSession | null, public readonly show?: { title: string; starts_at: Date; seller_name: string | null }) {
    super("Haggle TV is busy");
  }
}

/**
 * Take the stage: a fresh stream key for this seller's turn. Nothing goes on
 * air until they press Go live in the studio.
 */
export async function takeStage(sellerId: string, title: string, minutes: number): Promise<StageSession> {
  const channelId = await haggleChannelId();
  if (!channelId) throw new Error("Haggle TV channel missing");
  const now = new Date();
  const clash = await showInWindow(sellerId, now, new Date(+now + minutes * 60_000));
  if (clash) throw new StageBusy(null, clash);
  await expireSessions();
  const key = newKey();
  try {
    const id = await transaction(async (client) => {
      const ins = await client.query<{ id: string }>(
        `INSERT INTO haggle_tv_sessions (channel_id, seller_id, title, minutes, stream_key)
         VALUES ($1,$2,$3,$4,$5) RETURNING id`,
        [channelId, sellerId, title, minutes, key]
      );
      await client.query("UPDATE channels SET stream_key = $2 WHERE id = $1", [channelId, key]);
      return ins.rows[0].id;
    });
    const { rows } = await query<StageSession>(
      `SELECT ${SESSION_COLS} FROM haggle_tv_sessions s JOIN users u ON u.id = s.seller_id WHERE s.id = $1`,
      [id]
    );
    emitStage(channelId);
    return rows[0];
  } catch (err) {
    if ((err as { code?: string }).code === "23505") throw new StageBusy(await currentSession());
    throw err;
  }
}

/** The seller pressed Go live: the turn runs until `endsAt`. */
export async function markLive(sessionId: string, endsAt: Date): Promise<void> {
  await query(
    "UPDATE haggle_tv_sessions SET status = 'live', went_live_at = COALESCE(went_live_at, NOW()), ends_at = $2 WHERE id = $1",
    [sessionId, endsAt]
  );
}

/** Link the seller's live shop (auctions, pins) to their turn. */
export async function attachLiveShop(sessionId: string, liveShopId: string): Promise<void> {
  await query("UPDATE haggle_tv_sessions SET live_shop_id = $2 WHERE id = $1", [sessionId, liveShopId]);
}

/**
 * Give the stage back: off the air, the live shop closed, and a new stream key
 * so the seller's software can't reconnect.
 */
export async function endSession(sessionId: string, reason: string): Promise<void> {
  const { rows } = await query<{ channel_id: string; seller_id: string; live_shop_id: string | null }>(
    `UPDATE haggle_tv_sessions SET status = 'ended', ended_at = NOW(), end_reason = $2
      WHERE id = $1 AND status IN ('setup','live') RETURNING channel_id, seller_id, live_shop_id`,
    [sessionId, reason.slice(0, 20)]
  );
  const s = rows[0];
  if (!s) return;
  await query("UPDATE channels SET stream_key = $2 WHERE id = $1", [s.channel_id, newKey()]);
  const cut = await query(
    "UPDATE schedule SET end_time = NOW() WHERE channel_id = $1 AND is_live AND start_time <= NOW() AND end_time > NOW()",
    [s.channel_id]
  );
  if (cut.rowCount) await redisClient.set(`playout:cut:${s.channel_id}`, "1", "EX", 15);
  // Close the seller's live shops on Haggle TV (the one linked, and any other left open).
  const shops = await query<{ id: string }>(
    `UPDATE live_shops SET status = 'ended', ended_at = NOW()
      WHERE channel_id = $1 AND host_id = $2 AND status = 'live' RETURNING id`,
    [s.channel_id, s.seller_id]
  );
  if (shops.rowCount) {
    await redisClient.del(`liveshop:active:${s.channel_id}`);
    await redisClient.del(`pinnedproduct:${s.channel_id}`);
  }
  try {
    const io = getIo();
    for (const sh of shops.rows) io.to(rooms.channel(s.channel_id)).emit("live-shop-ended", { liveShopId: sh.id });
    io.to(rooms.channel(s.channel_id)).emit("schedule-updated", { channelId: s.channel_id });
  } catch {
    /* socket optional */
  }
  emitStage(s.channel_id);
}

/** End turns whose time is up, and stage holds nobody used. */
export async function expireSessions(): Promise<void> {
  const { rows } = await query<{ id: string; status: string }>(
    `SELECT id, status FROM haggle_tv_sessions
      WHERE (status = 'setup' AND created_at < NOW() - ($1 || ' minutes')::interval)
         OR (status = 'live' AND ends_at IS NOT NULL AND ends_at <= NOW())`,
    [String(SETUP_MINUTES)]
  );
  for (const r of rows) {
    await endSession(r.id, r.status === "setup" ? "unused" : "time_up").catch((err) =>
      logger.warn({ err, session: r.id }, "haggle tv: couldn't end session")
    );
  }
}

/** Run with the other 5-minute sweeps. */
export async function haggleTvSweep(): Promise<void> {
  await expireSessions();
}

function emitStage(channelId: string): void {
  try {
    getIo().to(rooms.channel(channelId)).emit("haggle-tv-stage", { channelId });
  } catch {
    /* socket optional */
  }
}

/**
 * May this user sell on this channel right now (start a live shop, an auction,
 * a flash sale)? Network staff anywhere; a channel's own team on its channel;
 * on Haggle TV, only the seller whose turn it is; on other network channels,
 * any approved seller (as before).
 */
export async function canSellLiveOn(
  user: AuthUser,
  channelId: string
): Promise<{ ok: true } | { ok: false; message: string }> {
  if (isNetworkStaff(user)) return { ok: true };
  if (await isHaggleChannel(channelId)) {
    const s = await sessionHeldBy(user.id);
    return s ? { ok: true } : { ok: false, message: "Take the Haggle TV stage first (Live Shop → Haggle TV)." };
  }
  if (await getChannelAccess(user, channelId)) return { ok: true };
  const { rows } = await query<{ is_network: boolean }>("SELECT is_network FROM channels WHERE id = $1", [channelId]);
  if (!rows[0]) return { ok: false, message: "Channel not found" };
  if (rows[0].is_network && (await isApprovedSeller(user.id))) return { ok: true };
  return { ok: false, message: "You don't run this channel" };
}
