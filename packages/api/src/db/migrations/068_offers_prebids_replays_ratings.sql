-- Make an offer on Buy It Now items, pre-bids on auctions lined up for a
-- scheduled show, replays of live shows, and seller ratings.

ALTER TABLE products ADD COLUMN IF NOT EXISTS accepts_offers BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS product_offers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  buyer_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  seller_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount_cents INTEGER NOT NULL,
  counter_cents INTEGER,
  -- pending → accepted → paid, or declined / countered / expired / failed
  status VARCHAR(16) NOT NULL DEFAULT 'pending',
  message VARCHAR(300),
  order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT NOW() + interval '24 hours',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_offers_seller ON product_offers (seller_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_offers_buyer ON product_offers (buyer_id, created_at DESC);

CREATE TABLE IF NOT EXISTS haggle_prebids (
  auction_id UUID NOT NULL REFERENCES haggle_auctions(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  max_cents INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (auction_id, user_id)
);

ALTER TABLE live_shops ADD COLUMN IF NOT EXISTS replay_video_id UUID REFERENCES videos(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS seller_ratings (
  order_id UUID PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE,
  seller_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  buyer_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  stars SMALLINT NOT NULL CHECK (stars BETWEEN 1 AND 5),
  comment VARCHAR(500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_seller_ratings_seller ON seller_ratings (seller_id, created_at DESC);
