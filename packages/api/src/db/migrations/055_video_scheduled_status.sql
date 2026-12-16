-- "scheduled": a video that finished processing and is waiting to be released.
-- Every viewer-facing query asks for status = 'ready', so it stays hidden.
-- On its own: a new enum value can't be used in the transaction that adds it.
ALTER TYPE video_status ADD VALUE IF NOT EXISTS 'scheduled';
