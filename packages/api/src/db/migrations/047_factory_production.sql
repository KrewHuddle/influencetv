-- 047: Media Factory Phase 2 — analysis and micro-episode production.
-- Additive only: no existing table is altered. Rendered episodes and caption
-- files are stored as media_files rows (roles 'render' and 'subtitle').

-- ─── Analysis: scenes, silences, transcript ───
CREATE TABLE IF NOT EXISTS factory_analyses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id UUID NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
  file_id UUID NOT NULL REFERENCES media_files(id) ON DELETE CASCADE,
  status VARCHAR(20) NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued','running','completed','failed')),
  progress SMALLINT NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  scene_threshold NUMERIC(5,2) NOT NULL DEFAULT 10,
  transcribe BOOLEAN NOT NULL DEFAULT true,
  -- per stage: 'pending' | 'done' | 'skipped' | 'failed' (+ reason)
  stages JSONB NOT NULL DEFAULT '{}'::jsonb,
  duration_seconds NUMERIC(12,3),
  scene_count INTEGER,
  silences JSONB NOT NULL DEFAULT '[]'::jsonb, -- [[start,end],...]
  transcript_id UUID,
  error TEXT,
  requested_by UUID REFERENCES users(id) ON DELETE SET NULL,
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_factory_analyses_file ON factory_analyses (file_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_factory_analyses_live
  ON factory_analyses (file_id) WHERE status IN ('queued','running');

CREATE TABLE IF NOT EXISTS factory_scenes (
  analysis_id UUID NOT NULL REFERENCES factory_analyses(id) ON DELETE CASCADE,
  idx INTEGER NOT NULL,
  start_seconds NUMERIC(12,3) NOT NULL,
  end_seconds NUMERIC(12,3) NOT NULL,
  cut_score NUMERIC(8,3),
  PRIMARY KEY (analysis_id, idx)
);

CREATE TABLE IF NOT EXISTS factory_transcripts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id UUID NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
  file_id UUID NOT NULL REFERENCES media_files(id) ON DELETE CASCADE,
  provider VARCHAR(40) NOT NULL,
  model VARCHAR(120),
  language VARCHAR(20),
  full_text TEXT NOT NULL DEFAULT '',
  segment_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_factory_transcripts_file ON factory_transcripts (file_id, created_at DESC);

CREATE TABLE IF NOT EXISTS factory_transcript_segments (
  transcript_id UUID NOT NULL REFERENCES factory_transcripts(id) ON DELETE CASCADE,
  idx INTEGER NOT NULL,
  start_seconds NUMERIC(12,3) NOT NULL,
  end_seconds NUMERIC(12,3) NOT NULL,
  text TEXT NOT NULL,
  PRIMARY KEY (transcript_id, idx)
);

-- ─── Story analysis (AI or heuristic episode plan), cached by input hash ───
CREATE TABLE IF NOT EXISTS factory_story_analyses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id UUID NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
  analysis_id UUID NOT NULL REFERENCES factory_analyses(id) ON DELETE CASCADE,
  provider VARCHAR(40) NOT NULL CHECK (provider IN ('anthropic','heuristic')),
  model VARCHAR(120),
  input_hash CHAR(64) NOT NULL,
  target_episode_seconds INTEGER NOT NULL,
  result JSONB NOT NULL,
  input_tokens INTEGER,
  output_tokens INTEGER,
  cost_cents NUMERIC(12,4) NOT NULL DEFAULT 0,
  fallback_reason TEXT,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_factory_story_cache
  ON factory_story_analyses (analysis_id, provider, COALESCE(model, ''), input_hash);

-- ─── Branding ───
CREATE TABLE IF NOT EXISTS branding_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(120) NOT NULL UNIQUE,
  intro_text VARCHAR(200),
  outro_text VARCHAR(200),
  intro_seconds NUMERIC(5,2) NOT NULL DEFAULT 3 CHECK (intro_seconds BETWEEN 0 AND 15),
  outro_seconds NUMERIC(5,2) NOT NULL DEFAULT 4 CHECK (outro_seconds BETWEEN 0 AND 20),
  background_color CHAR(7) NOT NULL DEFAULT '#0b0b10' CHECK (background_color ~ '^#[0-9a-fA-F]{6}$'),
  text_color CHAR(7) NOT NULL DEFAULT '#ffffff' CHECK (text_color ~ '^#[0-9a-fA-F]{6}$'),
  output_width INTEGER NOT NULL DEFAULT 1280 CHECK (output_width IN (640, 854, 1280, 1920)),
  output_height INTEGER NOT NULL DEFAULT 720 CHECK (output_height IN (360, 480, 720, 1080)),
  burn_captions BOOLEAN NOT NULL DEFAULT false,
  normalize_audio BOOLEAN NOT NULL DEFAULT true,
  is_default BOOLEAN NOT NULL DEFAULT false,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_branding_default ON branding_templates (is_default) WHERE is_default;

INSERT INTO branding_templates (name, intro_text, outro_text, is_default)
VALUES ('Influence TV Standard', 'Influence TV presents', 'Watch more on Influence TV', true)
ON CONFLICT (name) DO NOTHING;

-- ─── Micro-series and episodes ───
CREATE TABLE IF NOT EXISTS micro_series (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id UUID NOT NULL REFERENCES media_assets(id) ON DELETE RESTRICT,
  file_id UUID NOT NULL REFERENCES media_files(id) ON DELETE RESTRICT,
  story_analysis_id UUID REFERENCES factory_story_analyses(id) ON DELETE SET NULL,
  branding_template_id UUID REFERENCES branding_templates(id) ON DELETE SET NULL,
  title VARCHAR(300) NOT NULL,
  logline TEXT,
  description TEXT,
  target_episode_seconds INTEGER NOT NULL DEFAULT 300 CHECK (target_episode_seconds BETWEEN 30 AND 1800),
  status VARCHAR(20) NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','in_production','approved','archived')),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_micro_series_asset ON micro_series (asset_id);

CREATE TABLE IF NOT EXISTS micro_episodes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  series_id UUID NOT NULL REFERENCES micro_series(id) ON DELETE CASCADE,
  episode_number INTEGER NOT NULL CHECK (episode_number > 0),
  title VARCHAR(300) NOT NULL,
  synopsis TEXT,
  hook TEXT,
  status VARCHAR(20) NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','rendering','rendered','approved','rejected')),
  current_edl_id UUID,
  approved_render_id UUID,
  reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  review_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (series_id, episode_number)
);

-- Versioned, immutable edit decision lists. clips: [{start, end, label?}] in source seconds.
CREATE TABLE IF NOT EXISTS editing_decision_lists (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  episode_id UUID NOT NULL REFERENCES micro_episodes(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  clips JSONB NOT NULL,
  total_seconds NUMERIC(12,3) NOT NULL,
  source VARCHAR(20) NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','anthropic','heuristic')),
  note TEXT,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (episode_id, version)
);

-- ─── Renders ───
CREATE TABLE IF NOT EXISTS render_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  episode_id UUID NOT NULL REFERENCES micro_episodes(id) ON DELETE CASCADE,
  edl_id UUID NOT NULL REFERENCES editing_decision_lists(id) ON DELETE RESTRICT,
  branding JSONB NOT NULL,            -- snapshot of the template at request time
  status VARCHAR(20) NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued','running','completed','failed','cancelled')),
  progress SMALLINT NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  output_file_id UUID REFERENCES media_files(id) ON DELETE SET NULL,
  srt_file_id UUID REFERENCES media_files(id) ON DELETE SET NULL,
  vtt_file_id UUID REFERENCES media_files(id) ON DELETE SET NULL,
  warnings JSONB NOT NULL DEFAULT '[]'::jsonb,
  error TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  requested_by UUID REFERENCES users(id) ON DELETE SET NULL,
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_render_jobs_episode ON render_jobs (episode_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_render_jobs_live
  ON render_jobs (episode_id) WHERE status IN ('queued','running');
