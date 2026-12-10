-- Phone apps: where to send push notifications (Expo push tokens).
-- Signed-out viewers get notifications too, so a token needs no user.
CREATE TABLE IF NOT EXISTS push_tokens (
  token VARCHAR(255) PRIMARY KEY,
  platform VARCHAR(10) NOT NULL CHECK (platform IN ('ios', 'android')),
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  -- What this device wants to hear about.
  notify_live BOOLEAN NOT NULL DEFAULT TRUE,
  notify_episodes BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
