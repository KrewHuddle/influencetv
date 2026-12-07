-- Live shows in the schedule. During a live slot the playout engine relays the
-- channel's live ingest (rtmp live/<stream_key>) into the channel's output,
-- and holds the slate whenever the feed is not up.
ALTER TABLE schedule ADD COLUMN IF NOT EXISTS is_live BOOLEAN NOT NULL DEFAULT false;
