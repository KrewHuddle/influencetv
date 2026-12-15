-- When a video joined its show. The Transit feed puts episodes added in the
-- last few days near the top, so new episodes get seen instead of sinking
-- into the shuffle. A trigger stamps it on every path that files a video.
ALTER TABLE videos ADD COLUMN IF NOT EXISTS show_added_at TIMESTAMPTZ;

CREATE OR REPLACE FUNCTION videos_stamp_show_added() RETURNS trigger AS $$
BEGIN
  IF NEW.show_id IS NOT NULL AND (TG_OP = 'INSERT' OR OLD.show_id IS DISTINCT FROM NEW.show_id) THEN
    NEW.show_added_at := NOW();
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_videos_show_added ON videos;
CREATE TRIGGER trg_videos_show_added BEFORE INSERT OR UPDATE OF show_id ON videos
  FOR EACH ROW EXECUTE FUNCTION videos_stamp_show_added();

-- Episodes filed on Dec 14-15 2026 (Our Tapestry Life Ep 2 clips, Sunday Nights
-- Ep. 34, Duck and Cover) count as new; everything older does not.
UPDATE videos SET show_added_at = NOW()
 WHERE show_id IS NOT NULL AND show_added_at IS NULL
   AND (id::text LIKE 'afa8d332%' OR id::text LIKE '60819e95%' OR id::text LIKE 'e487b4ab%'
     OR id::text LIKE '6c28e488%' OR id::text LIKE 'f6bddaeb%' OR id::text LIKE '47a6f6b8%'
     OR id::text LIKE '9226ff3d%' OR id::text LIKE '2614105c%' OR id::text LIKE '8fa0c204%'
     OR id::text LIKE '96378c88%');
