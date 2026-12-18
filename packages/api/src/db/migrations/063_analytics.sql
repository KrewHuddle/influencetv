-- Network analytics: what people watch (and for how long), how many are on
-- each live channel over time, and every payment that came in through Stripe.

-- One row per playback: a player checks in every ~30s while it plays.
CREATE TABLE IF NOT EXISTS watch_sessions (
  id UUID PRIMARY KEY,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  anon_id VARCHAR(64),
  app VARCHAR(16) NOT NULL DEFAULT 'influence',      -- influence | transit
  platform VARCHAR(16) NOT NULL DEFAULT 'web',       -- web | ios | android | firetv | roku
  kind VARCHAR(8) NOT NULL DEFAULT 'vod',            -- vod | live
  video_id UUID REFERENCES videos(id) ON DELETE SET NULL,
  channel_id UUID REFERENCES channels(id) ON DELETE SET NULL,
  show_id UUID REFERENCES shows(id) ON DELETE SET NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  seconds INTEGER NOT NULL DEFAULT 0,
  max_position INTEGER,
  duration_seconds INTEGER
);
CREATE INDEX IF NOT EXISTS idx_watch_sessions_started ON watch_sessions (started_at);
CREATE INDEX IF NOT EXISTS idx_watch_sessions_channel ON watch_sessions (channel_id, started_at);
CREATE INDEX IF NOT EXISTS idx_watch_sessions_show ON watch_sessions (show_id, started_at);
CREATE INDEX IF NOT EXISTS idx_watch_sessions_live ON watch_sessions (last_seen_at) WHERE kind = 'live';

-- How many people were on each live channel, every 5 minutes.
CREATE TABLE IF NOT EXISTS channel_viewer_samples (
  channel_id UUID NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  at TIMESTAMPTZ NOT NULL,
  viewers INTEGER NOT NULL,
  PRIMARY KEY (channel_id, at)
);
CREATE INDEX IF NOT EXISTS idx_channel_viewer_samples_at ON channel_viewer_samples (at);

-- Every Stripe charge, sorted into what it paid for.
CREATE TABLE IF NOT EXISTS money_ledger (
  charge_id VARCHAR(64) PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL,
  app VARCHAR(16) NOT NULL,           -- influence | transit
  category VARCHAR(32) NOT NULL,      -- see services/moneySync.ts
  amount_cents INTEGER NOT NULL,
  fee_cents INTEGER NOT NULL DEFAULT 0,          -- Stripe's processing fee
  -- What the network keeps: the whole charge, or only its fee when the rest goes
  -- to a seller or channel's own Stripe account.
  network_cents INTEGER NOT NULL DEFAULT 0,
  refunded_cents INTEGER NOT NULL DEFAULT 0,
  channel_id UUID,
  description TEXT,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_money_ledger_created ON money_ledger (created_at);
