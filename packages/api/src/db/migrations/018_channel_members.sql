-- ─── channel_members ───
-- Who may run a channel from the self-service portal. Network staff
-- (moderator / channel_manager / super_admin) keep access to every channel
-- through the admin console and need no row here.
--   owner   — schedule, edit channel details, manage the team
--   manager — schedule and edit channel details
CREATE TABLE IF NOT EXISTS channel_members (
  channel_id UUID NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role VARCHAR(20) NOT NULL DEFAULT 'manager',
  added_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (channel_id, user_id),
  CONSTRAINT channel_members_role CHECK (role IN ('owner', 'manager'))
);
CREATE INDEX IF NOT EXISTS idx_channel_members_user ON channel_members (user_id);
