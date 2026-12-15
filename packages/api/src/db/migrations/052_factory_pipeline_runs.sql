-- Media Factory: batch pipeline runs.
--
-- One row per asset put through the whole production chain unattended:
-- wait for the download, analyze, plan episodes, create the series, render
-- every episode, approve them, publish into a collection. The run never
-- changes a copyright record: before rendering it checks the asset's rights
-- and, when they are not approved, parks in `waiting_rights` until a
-- copyright reviewer approves (the approval route resumes it). A run is
-- driven by ticks on the factory-pipeline queue; `ticks` dedupes them.

CREATE TABLE IF NOT EXISTS factory_pipeline_runs (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id      UUID NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
  status        TEXT NOT NULL DEFAULT 'queued'
                CHECK (status IN ('queued','running','waiting_rights','done','failed','cancelled')),
  step          TEXT NOT NULL DEFAULT 'acquire'
                CHECK (step IN ('acquire','analyze','plan','series','render','approve','publish','done')),
  options       JSONB NOT NULL DEFAULT '{}',
  analysis_id   UUID REFERENCES factory_analyses(id) ON DELETE SET NULL,
  plan_id       UUID REFERENCES factory_story_analyses(id) ON DELETE SET NULL,
  series_id     UUID REFERENCES micro_series(id) ON DELETE SET NULL,
  log           JSONB NOT NULL DEFAULT '[]',
  error         TEXT,
  ticks         INTEGER NOT NULL DEFAULT 0,
  created_by    UUID NOT NULL REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at   TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS factory_pipeline_runs_asset_idx ON factory_pipeline_runs(asset_id);
CREATE INDEX IF NOT EXISTS factory_pipeline_runs_status_idx ON factory_pipeline_runs(status);
-- One live run per asset at a time.
CREATE UNIQUE INDEX IF NOT EXISTS factory_pipeline_runs_live_asset_idx
  ON factory_pipeline_runs(asset_id) WHERE status IN ('queued','running','waiting_rights');
