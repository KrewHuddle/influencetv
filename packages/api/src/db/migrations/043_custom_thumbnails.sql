-- A thumbnail the owner uploaded; processing the video never replaces it.
ALTER TABLE videos ADD COLUMN IF NOT EXISTS thumbnail_custom BOOLEAN NOT NULL DEFAULT FALSE;
