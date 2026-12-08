-- Launch with one channel: "Influence TV" is the main channel, and every
-- other channel becomes on demand (page and library kept, no 24-hour stream)
-- until there is enough programming to bring it back.
INSERT INTO channels (name, slug, genre, description, stream_key, created_at, artwork_url, banner_url)
SELECT 'Influence TV', 'influence-tv', 'Network',
       'Stories. Culture. Faith. Life. The main channel of the Influence TV Network.',
       encode(gen_random_bytes(32), 'hex'),
       -- First in line, so it is channel 1.
       COALESCE((SELECT MIN(created_at) FROM channels), NOW()) - interval '1 day',
       'https://influencetvnetwork.com/art/brand/logo-square-1024.png',
       'https://influencetvnetwork.com/art/brand/network-banner-1920x1080.png'
WHERE NOT EXISTS (SELECT 1 FROM channels WHERE slug = 'influence-tv');

UPDATE channels SET is_main = false WHERE is_main AND slug <> 'influence-tv';
UPDATE channels SET is_main = true, mode = 'live' WHERE slug = 'influence-tv';

-- Programs already scheduled on the other channels keep airing, on the main
-- channel. Anything that would overlap something already moved stays put.
DO $$
DECLARE
  main_id UUID := (SELECT id FROM channels WHERE slug = 'influence-tv');
  s RECORD;
BEGIN
  FOR s IN
    SELECT id FROM schedule
     WHERE channel_id <> main_id AND start_time > NOW() + interval '5 minutes'
     ORDER BY start_time
  LOOP
    BEGIN
      UPDATE schedule SET channel_id = main_id WHERE id = s.id;
    EXCEPTION WHEN exclusion_violation THEN
      NULL;
    END;
  END LOOP;
END $$;

UPDATE channels SET mode = 'on_demand' WHERE slug <> 'influence-tv';
