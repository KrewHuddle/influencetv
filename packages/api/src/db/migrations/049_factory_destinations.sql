-- Media Factory: choose where a series airs before it goes live.
--
-- Destinations:
--   transit_app   the Transit TV app (shows with a Transit category)
--   influence_tv  Influence TV On Demand (Roku, Fire TV, web, mobile browse,
--                 search, show pages and the Transit TV channel feed)
--   linear        eligible for scheduled (live) channels
--
-- A collection lists the destinations its series may go to; the default is
-- the Transit TV app only. A series can narrow that at publish time
-- (micro_series.destinations); NULL means "the collection's".

ALTER TABLE programming_collections DROP CONSTRAINT IF EXISTS programming_collections_destinations_check;
ALTER TABLE programming_collections
  ALTER COLUMN destinations SET DEFAULT '{transit_app}',
  ADD CONSTRAINT programming_collections_destinations_check
    CHECK (destinations <@ ARRAY['transit_app','influence_tv','linear']::text[]);

-- Factory shorts are made for Transit TV: every collection starts there only.
-- Linear and Influence TV On Demand are opted into per collection.
UPDATE programming_collections SET destinations = '{transit_app}', updated_at = NOW();

ALTER TABLE micro_series
  ADD COLUMN IF NOT EXISTS destinations TEXT[]
    CHECK (destinations IS NULL OR (cardinality(destinations) > 0
           AND destinations <@ ARRAY['transit_app','influence_tv','linear']::text[]));

-- Existing factory shows need no change: they were published with the
-- Transit TV app as a destination, and Influence TV's catalogue now checks
-- the series' destinations before listing them.
