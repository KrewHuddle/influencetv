import { query } from "../config/database";
import { redisClient } from "../config/redis";
import { sendEmail } from "../config/email";
import { env } from "../config/env";
import { pushToUsers } from "./push";

const esc = (v: string) => v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/**
 * A seller's show just went live: tell their followers (phone push + email).
 * At most once per show.
 */
export async function notifyFollowersLive(liveShopId: string): Promise<void> {
  const first = await redisClient.set(`followers:live:${liveShopId}`, "1", "EX", 86400, "NX").catch(() => "OK");
  if (first !== "OK") return;
  const { rows } = await query<{ seller_id: string; seller_name: string; title: string | null; slug: string | null }>(
    `SELECT l.host_id AS seller_id, COALESCE(u.display_name, u.username) AS seller_name, l.title, c.slug
       FROM live_shops l JOIN users u ON u.id = l.host_id LEFT JOIN channels c ON c.id = l.channel_id
      WHERE l.id = $1`,
    [liveShopId]
  );
  const s = rows[0];
  if (!s) return;
  const path = s.slug ? `/live/${s.slug}` : `/shop/${s.seller_id}`;
  const f = await query<{ id: string; email: string | null }>(
    `SELECT u.id, u.email FROM seller_follows sf JOIN users u ON u.id = sf.follower_id WHERE sf.seller_id = $1`,
    [s.seller_id]
  );
  if (!f.rows.length) return;
  const title = `${s.seller_name} is live`;
  const body = s.title ?? "Live auctions and deals now";
  await pushToUsers(f.rows.map((r) => r.id), { title, body, data: { path } });
  const url = `${env.FRONTEND_URL}${path}`;
  for (const r of f.rows) {
    if (!r.email) continue;
    await sendEmail(
      r.email,
      `${s.seller_name} is live on Haggle TV`,
      `<p><strong>${esc(s.seller_name)}</strong> just went live: ${esc(body)}</p><p><a href="${url}">Watch and bid now</a></p>` +
        `<p style="color:#888;font-size:12px">You follow ${esc(s.seller_name)}. Unfollow on their shop page.</p>`,
      `${s.seller_name} just went live: ${body}. Watch: ${url}`
    ).catch(() => undefined);
  }
}
