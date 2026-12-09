-- Shows: a channel's library organised as Show → Season → Episodes.
-- Seasons are optional: a show can list its episodes without any.

CREATE TABLE IF NOT EXISTS shows (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id UUID NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  title VARCHAR(200) NOT NULL,
  slug VARCHAR(120) NOT NULL UNIQUE,
  description VARCHAR(4000),
  genre VARCHAR(100),
  poster_url VARCHAR(1000),   -- tall, 2:3
  banner_url VARCHAR(1000),   -- wide, 16:9
  -- Only published shows are shown to viewers.
  status VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_shows_channel ON shows (channel_id);

CREATE TABLE IF NOT EXISTS show_seasons (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  show_id UUID NOT NULL REFERENCES shows(id) ON DELETE CASCADE,
  number INTEGER NOT NULL CHECK (number > 0),
  title VARCHAR(200),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (show_id, number)
);

-- An episode is a video filed under a show (and maybe a season), in order.
ALTER TABLE videos
  ADD COLUMN IF NOT EXISTS show_id UUID REFERENCES shows(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS season_id UUID REFERENCES show_seasons(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS episode_number INTEGER;
CREATE INDEX IF NOT EXISTS idx_videos_show ON videos (show_id, season_id, episode_number);
