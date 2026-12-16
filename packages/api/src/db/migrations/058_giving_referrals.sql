-- Church / ministry giving on channels, and the creator's share of Haggle sales.

ALTER TABLE channels ADD COLUMN IF NOT EXISTS giving_enabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE channels ADD COLUMN IF NOT EXISTS giving_message TEXT;

CREATE TABLE IF NOT EXISTS donations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id UUID NOT NULL REFERENCES channels(id) ON DELETE RESTRICT,
  donor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  donor_name VARCHAR(120),
  donor_email VARCHAR(255),
  note TEXT,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  fee_cents INTEGER NOT NULL DEFAULT 0,
  refunded_cents INTEGER NOT NULL DEFAULT 0,
  -- pending → succeeded | failed | refunded
  status VARCHAR(20) NOT NULL DEFAULT 'pending',
  source VARCHAR(30) NOT NULL DEFAULT 'web',
  video_id UUID REFERENCES videos(id) ON DELETE SET NULL,
  stripe_payment_intent_id VARCHAR(100) UNIQUE,
  receipt_sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  succeeded_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_donations_channel ON donations (channel_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_donations_donor ON donations (donor_user_id);
