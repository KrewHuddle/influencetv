-- Transit TV genres: a fixed list picked in the admin (shows.genres), alongside
-- free-form tags. Existing tags that clearly name a genre are carried over.
ALTER TABLE shows ADD COLUMN IF NOT EXISTS genres TEXT[] NOT NULL DEFAULT '{}';
CREATE INDEX IF NOT EXISTS idx_shows_genres ON shows USING gin (genres) WHERE transit_category IS NOT NULL;

UPDATE shows s SET genres = ARRAY(
  SELECT DISTINCT g FROM unnest(s.tags) t,
    LATERAL (SELECT CASE lower(t)
      WHEN 'marriage' THEN 'marriage-family'
      WHEN 'relationships' THEN 'marriage-family'
      WHEN 'family' THEN 'marriage-family'
      WHEN 'comedy' THEN 'comedy'
      WHEN 'romance' THEN 'romance'
      WHEN 'entrepreneur' THEN 'hustle'
      WHEN 'hustle' THEN 'hustle'
      WHEN 'mental health' THEN 'real-talk'
      WHEN 'podcast' THEN 'real-talk'
      WHEN 'second chances' THEN 'second-chances'
      WHEN 'suspense' THEN 'suspense'
      WHEN 'revenge' THEN 'revenge'
    END AS g) m
  WHERE g IS NOT NULL)
WHERE s.transit_category IS NOT NULL AND s.genres = '{}';
