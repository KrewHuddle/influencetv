-- Media Factory: micro-series are for the Transit TV app only.
--
-- Migration 049 let a collection opt into Influence TV On Demand and linear
-- channels. Factory shorts are made for the Transit TV app, so a collection
-- (and a series' override) may now name that destination and nothing else.
-- The linear scheduler still asks for collections that include 'linear'; after
-- this no factory collection can, so it never picks a factory series.
--
-- A show in the Transit TV app also needs a Transit category: the API now
-- refuses a collection without one (TRANSIT_CATEGORY_REQUIRED) and publish
-- refuses instead of creating a hidden show. Existing collections without a
-- category are left as they are (the admin page flags them); the data fix for
-- the pilot collection is listed in the PR that ships this migration.

ALTER TABLE programming_collections DROP CONSTRAINT IF EXISTS programming_collections_destinations_check;
UPDATE programming_collections SET destinations = '{transit_app}', updated_at = NOW()
 WHERE destinations IS DISTINCT FROM '{transit_app}';
ALTER TABLE programming_collections
  ALTER COLUMN destinations SET DEFAULT '{transit_app}',
  ADD CONSTRAINT programming_collections_destinations_check
    CHECK (cardinality(destinations) > 0 AND destinations <@ ARRAY['transit_app']::text[]);

ALTER TABLE micro_series DROP CONSTRAINT IF EXISTS micro_series_destinations_check;
UPDATE micro_series SET destinations = '{transit_app}', updated_at = NOW()
 WHERE destinations IS NOT NULL AND destinations IS DISTINCT FROM '{transit_app}';
ALTER TABLE micro_series
  ADD CONSTRAINT micro_series_destinations_check
    CHECK (destinations IS NULL OR (cardinality(destinations) > 0
           AND destinations <@ ARRAY['transit_app']::text[]));
