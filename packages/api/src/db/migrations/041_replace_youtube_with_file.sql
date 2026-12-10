-- Swap a YouTube title for the original file, keeping the same video (its
-- schedule slots, show and playlist places, products and stats stay put).
-- While the file processes the YouTube version keeps playing.
ALTER TABLE videos
  -- The YouTube id the file replaced, so re-importing that YouTube video
  -- doesn't add it again.
  ADD COLUMN IF NOT EXISTS replaced_youtube_id VARCHAR(20),
  -- Set while a replacement file is being processed.
  ADD COLUMN IF NOT EXISTS replacing_since TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS replace_error TEXT;

CREATE INDEX IF NOT EXISTS idx_videos_replaced_youtube
  ON videos (channel_id, replaced_youtube_id) WHERE replaced_youtube_id IS NOT NULL;
