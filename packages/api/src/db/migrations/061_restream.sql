-- Go Live & Sell: send a channel's live feed to Facebook, YouTube or any
-- RTMP address while it airs on Influence TV, with an optional "scan to buy"
-- QR code for the product being shown.

-- Set while someone is pushing a live feed to the channel's stream key.
ALTER TABLE channels ADD COLUMN IF NOT EXISTS live_ingest_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS restream_destinations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id UUID NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  platform VARCHAR(20) NOT NULL CHECK (platform IN ('facebook', 'youtube', 'tiktok', 'custom')),
  label VARCHAR(100) NOT NULL,
  rtmp_url VARCHAR(500) NOT NULL,
  -- AES-256-GCM, never returned by the API.
  stream_key_enc TEXT NOT NULL,
  key_last4 VARCHAR(8),
  -- Burn the pinned product's QR code into this copy of the feed.
  show_qr BOOLEAN NOT NULL DEFAULT TRUE,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_restream_destinations_channel ON restream_destinations (channel_id);
