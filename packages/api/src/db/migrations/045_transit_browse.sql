-- Transit TV browsing, organised like the category leaders: tags on every
-- show (Browse chips), Trending from the last 7 days of views, Hidden Gems
-- picked by the network, and a yearly Transit Pass.

ALTER TABLE shows
  ADD COLUMN IF NOT EXISTS tags TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS hidden_gem BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS idx_shows_tags ON shows USING gin (tags) WHERE transit_category IS NOT NULL;

-- Episode starts per show per day, for the Trending row.
CREATE TABLE IF NOT EXISTS transit_show_views (
  show_id UUID NOT NULL REFERENCES shows(id) ON DELETE CASCADE,
  day DATE NOT NULL DEFAULT CURRENT_DATE,
  views INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (show_id, day)
);
CREATE INDEX IF NOT EXISTS idx_transit_show_views_day ON transit_show_views (day);

ALTER TABLE transit_passes DROP CONSTRAINT IF EXISTS transit_passes_plan_check;
ALTER TABLE transit_passes ADD CONSTRAINT transit_passes_plan_check CHECK (plan IN ('weekly', 'monthly', 'yearly'));
