-- Media Factory Phase 3: Transit TV programming.
--
-- Approved micro-episodes are published as ordinary `videos` rows, so the
-- existing transcode pipeline, On Demand, the Transit TV app and linear playout
-- all pick them up unchanged. Programming (collections, clocks, dayparts) is
-- turned into rows of the existing `schedule` table; the existing PlayoutEngine
-- airs them, fills ad breaks through the existing ad decision engine and covers
-- any gap or unplayable item with filler. Everything here is additive.

-- ─── Publishing: one video per micro-episode ───
ALTER TABLE videos
  ADD COLUMN IF NOT EXISTS factory_episode_id UUID REFERENCES micro_episodes(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_videos_factory_episode ON videos (factory_episode_id) WHERE factory_episode_id IS NOT NULL;

-- ─── Transit production preset: large captions on a box, 1080p ───
ALTER TABLE branding_templates
  ADD COLUMN IF NOT EXISTS caption_font_size INTEGER NOT NULL DEFAULT 16 CHECK (caption_font_size BETWEEN 10 AND 40),
  ADD COLUMN IF NOT EXISTS caption_box BOOLEAN NOT NULL DEFAULT false;

INSERT INTO branding_templates (name, intro_text, outro_text, intro_seconds, outro_seconds,
                                output_width, output_height, burn_captions, normalize_audio,
                                caption_font_size, caption_box)
VALUES ('Influence Transit TV', 'Influence Transit TV', 'Next stop: more on Influence Transit TV', 2, 3,
        1920, 1080, true, true, 26, true)
ON CONFLICT (name) DO NOTHING;

-- ─── Programming collections (editable; these rows are only a starting set) ───
CREATE TABLE IF NOT EXISTS programming_collections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(120) NOT NULL UNIQUE,
  slug VARCHAR(120) NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  description TEXT,
  logo_url VARCHAR(1000),
  artwork_url VARCHAR(1000),
  -- Logo/intro/outro text, colours, caption style and output size for renders.
  branding_template_id UUID REFERENCES branding_templates(id) ON DELETE SET NULL,
  default_runtime_seconds INTEGER NOT NULL DEFAULT 180 CHECK (default_runtime_seconds BETWEEN 30 AND 1800),
  -- Highest rating allowed in the collection.
  max_rating content_rating NOT NULL DEFAULT 'PG',
  -- Advertising rules: no ad breaks at all, or a cap on break length.
  ads_allowed BOOLEAN NOT NULL DEFAULT true,
  max_ad_seconds INTEGER NOT NULL DEFAULT 60 CHECK (max_ad_seconds BETWEEN 0 AND 300),
  -- Where its episodes go: 'transit_app' (Transit TV app + On Demand) and/or
  -- 'linear' (eligible for scheduled channels).
  destinations TEXT[] NOT NULL DEFAULT '{transit_app,linear}'
    CHECK (destinations <@ ARRAY['transit_app','linear']::text[]),
  -- Category in the Transit TV app (shows.transit_category); NULL = not in the app's rows.
  transit_category VARCHAR(20)
    CHECK (transit_category IS NULL OR transit_category IN ('drama','motivation','business','cooking','faith')),
  -- Channel that owns the published shows (defaults to Transit TV).
  channel_id UUID REFERENCES channels(id) ON DELETE SET NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO programming_collections (name, slug, default_runtime_seconds, max_rating, transit_category, description)
VALUES
  ('The 5-Minute Western',      'five-minute-western',     300, 'PG', 'drama', 'Classic westerns cut into five-minute chapters.'),
  ('Classic Comedy Express',    'classic-comedy-express',  180, 'PG', NULL,    'Vintage comedy in quick bites.'),
  ('Mystery in Minutes',        'mystery-in-minutes',      240, 'PG', 'drama', 'Whodunits told a few minutes at a time.'),
  ('History in 180 Seconds',    'history-in-180-seconds',  180, 'G',  NULL,    'Archival history, three minutes at a time.'),
  ('Cartoon Express',           'cartoon-express',         180, 'G',  NULL,    'Classic animation for all ages.'),
  ('Faith in Minutes',          'faith-in-minutes',        180, 'G',  'faith', 'Short inspirational programming.'),
  ('American Stories',          'american-stories',        240, 'PG', NULL,    'Stories from American life and archives.'),
  ('Black History in Minutes',  'black-history-in-minutes',180, 'PG', NULL,    'Black history from the archives.'),
  ('Science Express',           'science-express',         180, 'G',  NULL,    'Classic science films, quickly.'),
  ('Movie Express',             'movie-express',           300, 'PG', 'drama', 'Feature films as micro-series.'),
  ('Influence QuickPlay',       'influence-quickplay',     120, 'PG', NULL,    'A bit of everything, fast.')
ON CONFLICT (slug) DO NOTHING;

ALTER TABLE micro_series
  ADD COLUMN IF NOT EXISTS collection_id UUID REFERENCES programming_collections(id) ON DELETE SET NULL,
  -- The show the series is published under (shows → episodes in the apps).
  ADD COLUMN IF NOT EXISTS show_id UUID REFERENCES shows(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_micro_series_collection ON micro_series (collection_id);

-- ─── Programming clocks ───
-- An ordered list of segments that repeats. Segment kinds:
--   ident       network identification (plays ident_video_id when set)
--   program     episodes from the block's collections, packed to fit
--   ad_break    an ad break the existing ad decision engine fills at air time
--   transition  network transition (plays transition_video_id when set)
-- An ident/transition with no video set is skipped (its time is not reserved).
CREATE TABLE IF NOT EXISTS programming_clocks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(120) NOT NULL UNIQUE,
  description TEXT,
  -- Which transportation provider this clock was made for (free text).
  provider VARCHAR(120),
  segments JSONB NOT NULL,
  ident_video_id UUID REFERENCES videos(id) ON DELETE SET NULL,
  transition_video_id UUID REFERENCES videos(id) ON DELETE SET NULL,
  is_default BOOLEAN NOT NULL DEFAULT false,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (jsonb_typeof(segments) = 'array' AND jsonb_array_length(segments) BETWEEN 1 AND 20)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_programming_clocks_default ON programming_clocks (is_default) WHERE is_default;

-- The default five-minute Transit clock from the specification. The 0:05–0:15
-- story hook is the opening of each episode (the planner writes a hook for every
-- episode), so it sits inside the program segment.
INSERT INTO programming_clocks (name, description, segments, is_default)
VALUES ('Transit TV 5-minute', 'Default five-minute Transit TV clock.',
        '[{"kind":"ident","seconds":5,"label":"Network identification"},
          {"kind":"program","seconds":260,"label":"Story hook + entertainment"},
          {"kind":"ad_break","seconds":30,"label":"Sponsor or advertisement"},
          {"kind":"transition","seconds":5,"label":"Network transition"}]'::jsonb, true)
ON CONFLICT (name) DO NOTHING;

-- ─── Dayparts: which collections air when, on which channel ───
ALTER TABLE channels
  ADD COLUMN IF NOT EXISTS timezone VARCHAR(64) NOT NULL DEFAULT 'America/New_York';

CREATE TABLE IF NOT EXISTS programming_blocks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id UUID NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  name VARCHAR(120) NOT NULL,
  clock_id UUID NOT NULL REFERENCES programming_clocks(id) ON DELETE RESTRICT,
  -- Collections rotated through inside the block, in this order.
  collection_ids UUID[] NOT NULL CHECK (cardinality(collection_ids) BETWEEN 1 AND 20),
  -- 0 = Sunday … 6 = Saturday, in the channel's time zone.
  days_of_week SMALLINT[] NOT NULL DEFAULT '{0,1,2,3,4,5,6}'
    CHECK (cardinality(days_of_week) BETWEEN 1 AND 7 AND days_of_week <@ ARRAY[0,1,2,3,4,5,6]::smallint[]),
  -- Local wall-clock window. end < start runs past midnight; end = start runs all day.
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  -- When two blocks overlap, the higher priority wins.
  priority SMALLINT NOT NULL DEFAULT 0,
  -- An episode does not repeat on this channel within this many hours.
  min_repeat_hours INTEGER NOT NULL DEFAULT 24 CHECK (min_repeat_hours BETWEEN 0 AND 720),
  active BOOLEAN NOT NULL DEFAULT true,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_programming_blocks_channel ON programming_blocks (channel_id) WHERE active;

-- ─── Generated schedules ───
CREATE TABLE IF NOT EXISTS schedule_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id UUID NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  window_start TIMESTAMPTZ NOT NULL,
  window_end TIMESTAMPTZ NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'committed' CHECK (status IN ('committed','undone')),
  items INTEGER NOT NULL DEFAULT 0,
  episodes INTEGER NOT NULL DEFAULT 0,
  ad_breaks INTEGER NOT NULL DEFAULT 0,
  program_seconds INTEGER NOT NULL DEFAULT 0,
  ad_seconds INTEGER NOT NULL DEFAULT 0,
  gap_seconds INTEGER NOT NULL DEFAULT 0,
  warnings JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  undone_at TIMESTAMPTZ,
  CHECK (window_end > window_start)
);
CREATE INDEX IF NOT EXISTS idx_schedule_runs_channel ON schedule_runs (channel_id, created_at DESC);

-- Rows a run wrote; manual rows have no run and are never touched by one.
ALTER TABLE schedule
  ADD COLUMN IF NOT EXISTS factory_run_id UUID REFERENCES schedule_runs(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_schedule_factory_run ON schedule (factory_run_id) WHERE factory_run_id IS NOT NULL;
