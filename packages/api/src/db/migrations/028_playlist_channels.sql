-- Playlist channels: a channel that loops a list of videos on a shared clock.
-- Every viewer sees the same moment, with no rewind, and each viewer's player
-- loads the videos directly, so the streaming server does no work for them.
ALTER TABLE channels DROP CONSTRAINT IF EXISTS channels_mode_check;
ALTER TABLE channels ADD CONSTRAINT channels_mode_check
  CHECK (mode IN ('live', 'on_demand', 'playlist'));

ALTER TABLE channels
  -- The moment the loop's clock started. Position = (now - this) mod loop length.
  ADD COLUMN IF NOT EXISTS playlist_started_at TIMESTAMPTZ,
  -- Seconds of ad break after each video (0 = no breaks).
  ADD COLUMN IF NOT EXISTS playlist_break_seconds INTEGER NOT NULL DEFAULT 0
    CHECK (playlist_break_seconds BETWEEN 0 AND 300);

CREATE TABLE IF NOT EXISTS channel_playlist_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id UUID NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  video_id UUID NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_playlist_items_channel ON channel_playlist_items (channel_id, position);
