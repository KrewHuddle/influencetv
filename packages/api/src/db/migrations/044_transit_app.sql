-- Transit TV app: inspiring short shows on the go, with coins, an ad unlock
-- and the Transit Pass. Content stays in the usual Show → Season → Episodes
-- library; these columns put a show in the Transit TV app and price it.

-- A show is in the Transit TV app when it has a category.
--   free_episodes NULL  → every episode is free (motivation, tips, cooking…)
--   free_episodes N     → episodes 1..N are free, the rest cost coin_price
--   featured_rank       → lower comes first in the app's top row; NULL = not featured
ALTER TABLE shows
  ADD COLUMN IF NOT EXISTS transit_category VARCHAR(20),
  ADD COLUMN IF NOT EXISTS free_episodes INTEGER,
  ADD COLUMN IF NOT EXISTS coin_price INTEGER NOT NULL DEFAULT 40,
  ADD COLUMN IF NOT EXISTS featured_rank INTEGER;
ALTER TABLE shows DROP CONSTRAINT IF EXISTS shows_transit_category_check;
ALTER TABLE shows ADD CONSTRAINT shows_transit_category_check CHECK (
  transit_category IS NULL OR transit_category IN ('drama', 'motivation', 'business', 'cooking', 'faith')
);
ALTER TABLE shows DROP CONSTRAINT IF EXISTS shows_transit_pricing_check;
ALTER TABLE shows ADD CONSTRAINT shows_transit_pricing_check CHECK (
  (free_episodes IS NULL OR free_episodes >= 0) AND coin_price BETWEEN 1 AND 1000
);
CREATE INDEX IF NOT EXISTS idx_shows_transit ON shows (transit_category, featured_rank) WHERE transit_category IS NOT NULL;

-- A viewer's coins. The balance is the sum of the ledger, kept here for speed.
CREATE TABLE IF NOT EXISTS coin_wallets (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  balance INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0),
  last_bonus_on DATE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Every coin in or out. `ref` makes a purchase count once however often the
-- store or Stripe tells us about it.
CREATE TABLE IF NOT EXISTS coin_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  delta INTEGER NOT NULL CHECK (delta <> 0),
  reason VARCHAR(20) NOT NULL CHECK (reason IN ('purchase', 'unlock', 'daily_bonus', 'grant', 'refund')),
  source VARCHAR(20),                    -- stripe | apple | google | admin
  video_id UUID REFERENCES videos(id) ON DELETE SET NULL,
  amount_cents INTEGER,                  -- what the viewer paid, for purchases
  ref VARCHAR(255) UNIQUE,
  note VARCHAR(500),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_coin_ledger_user ON coin_ledger (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_coin_ledger_reason ON coin_ledger (reason, created_at DESC);

-- Episodes a viewer has unlocked, and how. Kept forever: an episode bought
-- once stays watchable, even after a Transit Pass ends.
CREATE TABLE IF NOT EXISTS episode_unlocks (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  video_id UUID NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
  method VARCHAR(10) NOT NULL CHECK (method IN ('coins', 'ad')),
  coins INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, video_id)
);
CREATE INDEX IF NOT EXISTS idx_episode_unlocks_day ON episode_unlocks (user_id, method, created_at);

-- Transit Pass: everything unlocked, no ads. Sold on the web (Stripe) and in
-- the app (Apple / Google, reported through RevenueCat).
CREATE TABLE IF NOT EXISTS transit_passes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan VARCHAR(10) NOT NULL CHECK (plan IN ('weekly', 'monthly')),
  source VARCHAR(10) NOT NULL CHECK (source IN ('stripe', 'apple', 'google', 'admin')),
  external_id VARCHAR(255) NOT NULL,
  status VARCHAR(30) NOT NULL,
  current_period_end TIMESTAMPTZ NOT NULL,
  cancel_at_period_end BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (source, external_id)
);
CREATE INDEX IF NOT EXISTS idx_transit_passes_user ON transit_passes (user_id, current_period_end DESC);

-- Rewarded ads that the ad network confirmed (AdMob server-side verification).
-- An "ad" unlock spends one of these, so an unlock can't be faked by the app.
CREATE TABLE IF NOT EXISTS ad_rewards (
  transaction_id VARCHAR(255) PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  video_id UUID REFERENCES videos(id) ON DELETE SET NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ad_rewards_user ON ad_rewards (user_id, used_at);
