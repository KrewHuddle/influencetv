-- Automatic channels: a channel can fill itself with every
-- ready video of a given length, network-wide. The videos stay on their own
-- channels too.
ALTER TABLE channels
  ADD COLUMN IF NOT EXISTS auto_min_seconds INTEGER,
  ADD COLUMN IF NOT EXISTS auto_max_seconds INTEGER;
ALTER TABLE channels DROP CONSTRAINT IF EXISTS channels_auto_length_check;
ALTER TABLE channels ADD CONSTRAINT channels_auto_length_check CHECK (
  (auto_min_seconds IS NULL AND auto_max_seconds IS NULL)
  OR (auto_min_seconds >= 0 AND auto_max_seconds > auto_min_seconds)
);

-- Transit TV: micro dramas and short-form, every video 1 to 5 minutes long.
-- An on-demand channel watched as a swipeable vertical feed, made for phones.
INSERT INTO channels (name, slug, genre, description, status, mode, review_status, approved_at,
                      is_network, playlist_started_at, auto_min_seconds, auto_max_seconds)
VALUES ('Transit TV', 'transit-tv', 'Short Form',
        'Micro dramas and short-form stories from across the network. Every episode is one to five minutes: made for the ride.',
        'active', 'on_demand', 'approved', NOW(), true, NOW(), 60, 300)
ON CONFLICT (slug) DO NOTHING;
