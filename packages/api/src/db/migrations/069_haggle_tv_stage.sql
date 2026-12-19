-- Haggle TV: a shared network channel any approved seller can go live on,
-- one seller at a time ("the stage"). Each turn on the stage gets its own
-- stream key, so a seller's key stops working when their turn ends.

INSERT INTO channels (name, slug, genre, description, is_network, mode, review_status, created_via)
VALUES (
  'Haggle TV',
  'haggle-tv',
  'Shopping',
  'Live auctions, flash deals and giveaways from Haggle TV sellers. Bid from your phone.',
  TRUE,
  'live',
  'approved',
  'admin'
)
ON CONFLICT (slug) DO NOTHING;

CREATE TABLE IF NOT EXISTS haggle_tv_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id UUID NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  seller_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title VARCHAR(200) NOT NULL,
  minutes INTEGER NOT NULL,
  -- setup (connecting, not on air yet) → live → ended
  status VARCHAR(12) NOT NULL DEFAULT 'setup',
  -- the channel's stream key during this turn (kept so replays can be matched)
  stream_key VARCHAR(255) NOT NULL,
  live_shop_id UUID REFERENCES live_shops(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  went_live_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ,
  end_reason VARCHAR(20)
);

-- One seller on the stage at a time.
CREATE UNIQUE INDEX IF NOT EXISTS haggle_tv_one_on_stage
  ON haggle_tv_sessions (channel_id) WHERE status IN ('setup', 'live');
CREATE INDEX IF NOT EXISTS idx_haggle_tv_sessions_key ON haggle_tv_sessions (stream_key);
CREATE INDEX IF NOT EXISTS idx_haggle_tv_sessions_seller ON haggle_tv_sessions (seller_id, created_at DESC);

-- Sellers can't sell until Stripe can pay them: details submitted and
-- transfers active on their Stripe account (checked against Stripe, cached here).
ALTER TABLE users ADD COLUMN IF NOT EXISTS seller_payouts_ready BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS seller_payouts_checked_at TIMESTAMPTZ;
