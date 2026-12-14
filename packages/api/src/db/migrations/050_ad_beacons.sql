-- Ads are counted when they actually start playing: the player fires a signed
-- beacon, and each beacon (one ad, one play) is counted at most once.
CREATE TABLE IF NOT EXISTS ad_beacons_seen (
  jti UUID PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ad_beacons_seen_created ON ad_beacons_seen (created_at);
