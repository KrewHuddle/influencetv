-- Tubi-style ad pods: breaks inside long shows on the live channels, and
-- natural pause points to place them at.

-- A schedule row can air part of a video: it starts this many seconds in.
ALTER TABLE schedule ADD COLUMN IF NOT EXISTS video_offset_seconds INTEGER NOT NULL DEFAULT 0;

-- Quiet moments in a video (seconds from the start) where an ad break fits.
ALTER TABLE videos ADD COLUMN IF NOT EXISTS ad_cue_points INTEGER[];
