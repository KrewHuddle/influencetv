-- ─── channel_invites ───
-- A channel-team seat offered to an email address that has no Influence TV
-- account yet. It turns into a channel_members row automatically the moment
-- an account with that email is verified (see services/channelTeam.ts).
CREATE TABLE IF NOT EXISTS channel_invites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id UUID NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  email VARCHAR(255) NOT NULL,
  role VARCHAR(20) NOT NULL DEFAULT 'manager',
  invited_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT channel_invites_role CHECK (role IN ('owner', 'manager')),
  CONSTRAINT channel_invites_email_lower CHECK (email = LOWER(email)),
  UNIQUE (channel_id, email)
);
CREATE INDEX IF NOT EXISTS idx_channel_invites_email ON channel_invites (email);
