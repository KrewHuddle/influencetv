// Transit TV: coins, unlocks, the Transit Pass, store events and ad rewards.
// The database part runs against TEST_DATABASE_URL (a throwaway, migrated
// database); without it only the signature checks run.
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? "postgresql://apex:apex@127.0.0.1:5433/apex_dev";
process.env.REDIS_URL ??= "redis://127.0.0.1:6380";
process.env.JWT_ACCESS_SECRET ??= "test_access_secret_0123456789";
process.env.JWT_REFRESH_SECRET ??= "test_refresh_secret_0123456789";

import { generateKeyPairSync, sign } from "crypto";
import { signedContent, verifyWithPem } from "../services/admobSsv";

describe("AdMob reward signatures", () => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const pem = publicKey.export({ type: "spki", format: "pem" }).toString();
  const content = "ad_network=5450213213286189855&ad_unit=123&custom_data=abc&reward_amount=1&reward_item=episode&timestamp=1700000000000&transaction_id=tx1&user_id=u1";
  const signature = sign("sha256", Buffer.from(content), { key: privateKey, dsaEncoding: "der" })
    .toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

  it("takes the signed part as everything before &signature=", () => {
    const parts = signedContent(`${content}&signature=${signature}&key_id=42`);
    expect(parts).toEqual({ content, signature, keyId: "42" });
  });
  it("accepts a genuine callback", () => {
    expect(verifyWithPem(content, signature, pem)).toBe(true);
  });
  it("rejects a callback that was changed", () => {
    expect(verifyWithPem(content.replace("user_id=u1", "user_id=u2"), signature, pem)).toBe(false);
  });
  it("rejects a callback with no signature", () => {
    expect(signedContent(content)).toBeNull();
  });
});

const withDb = process.env.TEST_DATABASE_URL ? describe : describe.skip;

withDb("Transit TV wallet and unlocks", () => {
  // Loaded here so the signature tests above don't need a database.
  /* eslint-disable @typescript-eslint/no-var-requires */
  const db = require("../config/database") as typeof import("../config/database");
  const t = require("../services/transit") as typeof import("../services/transit");
  const billing = require("../services/transitBilling") as typeof import("../services/transitBilling");
  /* eslint-enable @typescript-eslint/no-var-requires */

  let viewer: string;
  let other: string;
  let eps: string[];
  let freeShowEp: string;

  const cleanUp = async () => {
    await db.query("DELETE FROM videos WHERE creator_id IN (SELECT id FROM users WHERE email LIKE '%@transit.test')");
    await db.query("DELETE FROM channels WHERE slug = 'test-ch-transit'");
    await db.query("DELETE FROM users WHERE email LIKE '%@transit.test'");
  };

  beforeAll(async () => {
    await cleanUp();
    const u = await db.query<{ id: string }>(
      "INSERT INTO users (email) VALUES ('viewer@transit.test'), ('other@transit.test') RETURNING id"
    );
    [viewer, other] = u.rows.map((r) => r.id);
    const ch = await db.query<{ id: string }>(
      `INSERT INTO channels (name, slug, status, review_status) VALUES ('Test Ch', 'test-ch-transit', 'active', 'approved') RETURNING id`
    );
    const drama = await db.query<{ id: string }>(
      `INSERT INTO shows (channel_id, title, slug, status, transit_category, free_episodes, coin_price)
       VALUES ($1, 'Drama', 'drama-transit-test', 'published', 'drama', 1, 40) RETURNING id`,
      [ch.rows[0].id]
    );
    const tips = await db.query<{ id: string }>(
      `INSERT INTO shows (channel_id, title, slug, status, transit_category)
       VALUES ($1, 'Tips', 'tips-transit-test', 'published', 'business') RETURNING id`,
      [ch.rows[0].id]
    );
    eps = [];
    for (let n = 1; n <= 3; n++) {
      const v = await db.query<{ id: string }>(
        `INSERT INTO videos (creator_id, title, status, hls_url, show_id, episode_number)
         VALUES ($1, $2, 'ready', 'https://cdn/x.m3u8', $3, $4) RETURNING id`,
        [viewer, `Ep ${n}`, drama.rows[0].id, n]
      );
      eps.push(v.rows[0].id);
    }
    const f = await db.query<{ id: string }>(
      `INSERT INTO videos (creator_id, title, status, hls_url, show_id, episode_number)
       VALUES ($1, 'Tip 9', 'ready', 'https://cdn/y.m3u8', $2, 9) RETURNING id`,
      [viewer, tips.rows[0].id]
    );
    freeShowEp = f.rows[0].id;
  });

  afterAll(async () => {
    await cleanUp();
    await db.pool.end();
  });

  it("locks episodes past the free ones, for everyone, and leaves free shows open", async () => {
    const locked = await t.lockedFor(null, [...eps, freeShowEp]);
    expect([...locked.keys()].sort()).toEqual([eps[1], eps[2]].sort());
    expect(locked.get(eps[1])).toMatchObject({ position: 2, coinPrice: 40 });
  });

  it("takes the stream off locked rows only", async () => {
    const rows = await t.hideLocked(viewer, eps.map((id) => ({ id, hls_url: "u" })));
    expect(rows.map((r) => [r.locked, r.hls_url, r.coin_price])).toEqual([[false, "u", null], [true, null, 40], [true, null, 40]]);
  });

  it("refuses an unlock without enough coins", async () => {
    await expect(t.unlockWithCoins(viewer, eps[1])).rejects.toMatchObject({ code: "NOT_ENOUGH_COINS" });
  });

  it("credits a purchase once, however often it is reported", async () => {
    expect(await t.creditCoins({ userId: viewer, delta: 60, reason: "purchase", source: "stripe", ref: "stripe:cs_1" })).toBe(true);
    expect(await t.creditCoins({ userId: viewer, delta: 60, reason: "purchase", source: "stripe", ref: "stripe:cs_1" })).toBe(false);
    expect((await t.walletSummary(viewer)).coins).toBe(60);
  });

  it("spends coins on an episode, once", async () => {
    expect(await t.unlockWithCoins(viewer, eps[1])).toEqual({ unlocked: true, method: "coins", coins: 20 });
    expect(await t.unlockWithCoins(viewer, eps[1])).toMatchObject({ method: "already", coins: 20 });
    expect((await t.lockedFor(viewer, eps)).has(eps[1])).toBe(false);
    expect((await t.lockedFor(other, eps)).has(eps[1])).toBe(true);
  });

  it("gives the daily check-in once a day, and grows it over a streak", async () => {
    expect(await t.claimDailyBonus(viewer)).toBe(5);
    expect(await t.claimDailyBonus(viewer)).toBe(0);
    expect((await t.walletSummary(viewer)).checkIn).toMatchObject({ daysDone: 1, claimedToday: true });
    // Pretend day 3 was claimed yesterday: today is day 4.
    await db.query("UPDATE coin_wallets SET last_bonus_on = CURRENT_DATE - 1, bonus_streak = 3 WHERE user_id = $1", [viewer]);
    expect((await t.walletSummary(viewer)).checkIn).toMatchObject({ nextDay: 4, claimedToday: false });
    expect(await t.claimDailyBonus(viewer)).toBe(10);
    // A missed day starts over.
    await db.query("UPDATE coin_wallets SET last_bonus_on = CURRENT_DATE - 2, bonus_streak = 5 WHERE user_id = $1", [viewer]);
    expect(await t.claimDailyBonus(viewer)).toBe(5);
  });

  it("pays coins for a confirmed ad, once per ad", async () => {
    await expect(t.claimAdReward(viewer)).rejects.toMatchObject({ code: "NO_AD_REWARD" });
    const before = (await t.walletSummary(viewer)).coins;
    await db.query("INSERT INTO ad_rewards (transaction_id, user_id) VALUES ('ad-coins-1', $1)", [viewer]);
    expect(await t.claimAdReward(viewer)).toEqual({ given: 10, coins: before + 10 });
    await expect(t.claimAdReward(viewer)).rejects.toMatchObject({ code: "NO_AD_REWARD" });
    expect((await t.walletSummary(viewer)).adRewardsLeft).toBe(19);
  });

  it("needs a confirmed ad before an ad unlock, and uses it up", async () => {
    await expect(t.unlockWithAd(viewer, eps[2])).rejects.toMatchObject({ code: "NO_AD_REWARD" });
    await db.query("INSERT INTO ad_rewards (transaction_id, user_id, video_id) VALUES ('ad-1', $1, $2)", [viewer, eps[2]]);
    expect(await t.unlockWithAd(viewer, eps[2])).toMatchObject({ method: "ad" });
    expect((await t.walletSummary(viewer)).adUnlocksLeft).toBe(4);
    const used = await db.query("SELECT used_at FROM ad_rewards WHERE transaction_id = 'ad-1'");
    expect(used.rows[0].used_at).not.toBeNull();
  });

  it("opens everything with a store-bought Transit Pass, and ends it on refund", async () => {
    const base = { app_user_id: other, product_id: "transittv.pass.weekly", store: "APP_STORE", original_transaction_id: "orig-1" };
    expect(await billing.handleRevenueCatEvent({ ...base, type: "INITIAL_PURCHASE", expiration_at_ms: Date.now() + 7 * 86400_000 }))
      .toBe("pass weekly active");
    expect((await t.lockedFor(other, eps)).size).toBe(0);
    expect(await billing.handleRevenueCatEvent({ ...base, type: "CANCELLATION", cancel_reason: "CUSTOMER_SUPPORT" })).toBe("pass refunded");
    expect((await t.lockedFor(other, eps)).size).toBe(2);
  });

  it("credits store-bought coins once and ignores anonymous buyers", async () => {
    const e = { type: "NON_RENEWING_PURCHASE", app_user_id: other, product_id: "transittv.coins.600", store: "PLAY_STORE", transaction_id: "GPA.1", price: 5.99 };
    expect(await billing.handleRevenueCatEvent(e)).toBe("credited 660 coins");
    expect(await billing.handleRevenueCatEvent(e)).toBe("already credited");
    expect(await billing.handleRevenueCatEvent({ ...e, app_user_id: "$RCAnonymousID:abc", transaction_id: "GPA.2" }))
      .toBe("skipped: not a signed-in viewer");
    expect((await t.walletSummary(other)).coins).toBe(660);
  });
});
