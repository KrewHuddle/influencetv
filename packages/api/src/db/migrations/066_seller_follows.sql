-- Follow a seller: get a phone push and an email when their show goes live,
-- and see their scheduled shows.
CREATE TABLE IF NOT EXISTS seller_follows (
  follower_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  seller_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (follower_id, seller_id)
);
CREATE INDEX IF NOT EXISTS idx_seller_follows_seller ON seller_follows (seller_id);

-- A show can carry a short description for the Upcoming shows page.
ALTER TABLE live_shops ADD COLUMN IF NOT EXISTS description VARCHAR(500);
