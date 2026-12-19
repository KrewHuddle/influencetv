import { query, transaction } from "../config/database";
import { redisClient } from "../config/redis";
import { sendEmail } from "../config/email";
import { env } from "../config/env";
import { logger } from "../config/logger";

async function broadcast(room: string, event: string, payload: unknown): Promise<void> {
  await redisClient.publish("haggle:events", JSON.stringify({ room, event, payload })).catch(() => 0);
}

/**
 * End a giveaway: pick a random entrant, and if it's a product, make a $0
 * order (shipping on the seller) so it shows up in the seller's orders to ship.
 */
export async function endGiveaway(giveawayId: string): Promise<void> {
  const { rows } = await query<{
    id: string; channel_id: string; seller_id: string; product_id: string | null; title: string; status: string;
  }>("UPDATE giveaways SET status='ending' WHERE id=$1 AND status='live' RETURNING *", [giveawayId]);
  const g = rows[0];
  if (!g) return; // already ended

  const key = `giveaway:entries:${g.id}`;
  const entries = await redisClient.scard(key);
  const winnerId = entries ? await redisClient.srandmember(key) : null;
  await redisClient.del(`giveaway:active:${g.channel_id}`);

  if (!winnerId) {
    await query("UPDATE giveaways SET status='ended', entry_count=0 WHERE id=$1", [g.id]);
    await broadcast(`channel:${g.channel_id}`, "giveaway-ended", { giveawayId: g.id, winnerName: null, entries: 0 });
    return;
  }

  const w = await query<{ name: string; email: string; shipping_address: unknown }>(
    "SELECT COALESCE(display_name, username) AS name, email, shipping_address FROM users WHERE id=$1",
    [winnerId]
  );
  const winner = w.rows[0];

  let orderId: string | null = null;
  if (g.product_id) {
    try {
      orderId = await transaction(async (c) => {
        const o = await c.query<{ id: string }>(
          `INSERT INTO orders (buyer_id, seller_id, status, subtotal_cents, platform_fee_cents, seller_payout_cents,
                               shipping_cents, shipping_address)
           VALUES ($1,$2,'paid',0,0,0,0,$3) RETURNING id`,
          [winnerId, g.seller_id, winner?.shipping_address ? JSON.stringify(winner.shipping_address) : null]
        );
        await c.query(
          `INSERT INTO order_items (order_id, product_id, quantity, unit_price_cents, source)
           VALUES ($1,$2,1,0,'giveaway')`,
          [o.rows[0].id, g.product_id]
        );
        return o.rows[0].id;
      });
    } catch (err) {
      logger.warn({ err, giveawayId: g.id }, "giveaway order failed");
    }
  }

  await query("UPDATE giveaways SET status='ended', winner_id=$2, order_id=$3, entry_count=$4 WHERE id=$1", [
    g.id, winnerId, orderId, entries,
  ]);
  await broadcast(`channel:${g.channel_id}`, "giveaway-ended", {
    giveawayId: g.id,
    winnerName: winner?.name ?? "A viewer",
    entries,
  });
  await broadcast(`user:${winnerId}`, "giveaway-won", { giveawayId: g.id, title: g.title, orderId });
  if (winner?.email) {
    await sendEmail(
      winner.email,
      `You won the giveaway: ${g.title}`,
      `<p>Congratulations! You won <strong>${g.title.replace(/[<>&]/g, "")}</strong> in a live giveaway on Influence TV.</p>` +
        (orderId ? `<p>The seller will ship it to the address on your account. Track it here: <a href="${env.FRONTEND_URL}/account/orders">${env.FRONTEND_URL}/account/orders</a></p>` : ""),
      `You won ${g.title} in a live giveaway on Influence TV.`
    ).catch(() => undefined);
  }
}
