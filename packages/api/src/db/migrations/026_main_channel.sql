-- One main channel that the home page and the TV app open on, and channels
-- that are on demand only (a page and a library, no 24-hour stream).
ALTER TABLE channels
  ADD COLUMN IF NOT EXISTS is_main BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS mode VARCHAR(20) NOT NULL DEFAULT 'live'
    CHECK (mode IN ('live', 'on_demand'));
-- At most one main channel.
CREATE UNIQUE INDEX IF NOT EXISTS idx_channels_one_main ON channels ((true)) WHERE is_main;
