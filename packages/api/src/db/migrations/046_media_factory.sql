-- Influence Media Factory — Phase 1: acquisition foundation.
-- Additive only. See docs/media-factory/ARCHITECTURE.md §6.

-- ─── Factory roles (layered on top of the platform user_role) ───
CREATE TABLE IF NOT EXISTS factory_role_grants (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role VARCHAR(40) NOT NULL CHECK (role IN (
    'network_admin','acquisition_manager','copyright_reviewer','video_editor',
    'production_manager','programming_director','advertising_manager',
    'transportation_partner','screen_operator','read_only_analyst')),
  granted_by UUID REFERENCES users(id) ON DELETE SET NULL,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, role)
);

-- ─── Content source registry ───
CREATE TABLE IF NOT EXISTS media_sources (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug VARCHAR(60) UNIQUE NOT NULL,
  name VARCHAR(200) NOT NULL,
  -- adapter: code that talks to the source. 'manual' = catalog record + manual import only.
  adapter VARCHAR(40) NOT NULL DEFAULT 'manual',
  base_url VARCHAR(500) NOT NULL,
  search_endpoint VARCHAR(500),
  metadata_endpoint VARCHAR(500),
  download_endpoint VARCHAR(500),
  documentation_url VARCHAR(500),
  -- Hosts the downloader may fetch from. '*.example.org' matches subdomains.
  allowed_hosts TEXT[] NOT NULL DEFAULT '{}',
  auth_required BOOLEAN NOT NULL DEFAULT false,
  api_key_ref VARCHAR(100),           -- env var NAME holding the key, never the key
  rate_limit_per_minute INTEGER NOT NULL DEFAULT 30,
  supported_media_types TEXT[] NOT NULL DEFAULT '{video}',
  default_categories TEXT[] NOT NULL DEFAULT '{}',
  rights_info_available BOOLEAN NOT NULL DEFAULT false,
  automated_download BOOLEAN NOT NULL DEFAULT false,
  manual_import BOOLEAN NOT NULL DEFAULT true,
  reliability_score SMALLINT NOT NULL DEFAULT 50 CHECK (reliability_score BETWEEN 0 AND 100),
  status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled','error','planned')),
  notes TEXT,
  last_successful_connection TIMESTAMPTZ,
  last_discovery_run TIMESTAMPTZ,
  error_history JSONB NOT NULL DEFAULT '[]',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ─── Saved discovery searches / recurring jobs ───
CREATE TABLE IF NOT EXISTS discovery_searches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(200) NOT NULL,
  source_slug VARCHAR(60) NOT NULL REFERENCES media_sources(slug) ON UPDATE CASCADE,
  query TEXT NOT NULL,
  collection VARCHAR(120),
  category VARCHAR(80),
  filters JSONB NOT NULL DEFAULT '{}',
  target_count INTEGER,
  recurring_cron VARCHAR(60),         -- NULL = run on demand only
  is_preset BOOLEAN NOT NULL DEFAULT false,
  last_run_at TIMESTAMPTZ,
  last_result_count INTEGER,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (source_slug, name)
);

-- ─── Media assets: one work (movie, episode, documentary, short) from one source edition ───
CREATE TABLE IF NOT EXISTS media_assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id UUID NOT NULL REFERENCES media_sources(id),
  source_identifier VARCHAR(500) NOT NULL,   -- e.g. IA identifier, NASA id, Commons file title
  source_url VARCHAR(1000) NOT NULL,         -- human page
  title VARCHAR(500) NOT NULL,
  description TEXT,
  kind VARCHAR(30) NOT NULL DEFAULT 'movie' CHECK (kind IN
    ('movie','tv_episode','documentary','short','animation','commercial','other')),
  category VARCHAR(80),
  genres TEXT[] NOT NULL DEFAULT '{}',
  series_title VARCHAR(300),
  season_number INTEGER,
  episode_number INTEGER,
  release_year SMALLINT,
  release_date DATE,
  creators TEXT[] NOT NULL DEFAULT '{}',
  cast_members TEXT[] NOT NULL DEFAULT '{}',
  language VARCHAR(40),
  runtime_seconds INTEGER,
  collections TEXT[] NOT NULL DEFAULT '{}',
  subjects TEXT[] NOT NULL DEFAULT '{}',
  thumbnail_url VARCHAR(1000),
  claimed_license_url VARCHAR(500),
  claimed_rights_statement TEXT,
  license_class VARCHAR(40),                 -- output of licenses.ts
  quality_score SMALLINT,                    -- 0-100, from best available file
  est_micro_episodes INTEGER,
  status VARCHAR(30) NOT NULL DEFAULT 'discovered' CHECK (status IN
    ('discovered','queued','downloading','acquired','failed','rejected','archived')),
  raw_metadata JSONB NOT NULL DEFAULT '{}',  -- untrusted, stored as data
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (source_id, source_identifier)
);
CREATE INDEX IF NOT EXISTS idx_media_assets_status ON media_assets (status);
CREATE INDEX IF NOT EXISTS idx_media_assets_kind ON media_assets (kind);
CREATE INDEX IF NOT EXISTS idx_media_assets_category ON media_assets (category);
CREATE INDEX IF NOT EXISTS idx_media_assets_year ON media_assets (release_year);
CREATE INDEX IF NOT EXISTS idx_media_assets_search
  ON media_assets USING gin ((coalesce(title,'') || ' ' || coalesce(series_title,'')) gin_trgm_ops);

-- ─── Files: originals (immutable) and, later, derived files ───
CREATE TABLE IF NOT EXISTS media_files (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id UUID NOT NULL REFERENCES media_assets(id) ON DELETE RESTRICT,
  role VARCHAR(30) NOT NULL DEFAULT 'original' CHECK (role IN
    ('original','thumbnail','proxy','restored','transcript','subtitle','render','evidence')),
  source_filename VARCHAR(1000),
  source_download_url VARCHAR(2000),
  source_format VARCHAR(100),
  source_md5 CHAR(32),
  storage_driver VARCHAR(20) NOT NULL CHECK (storage_driver IN ('local','spaces')),
  storage_key VARCHAR(1000) NOT NULL,
  sha256 CHAR(64) NOT NULL,
  size_bytes BIGINT NOT NULL,
  mime_type VARCHAR(100),
  container VARCHAR(100),
  video_codec VARCHAR(60),
  audio_codec VARCHAR(60),
  width INTEGER,
  height INTEGER,
  frame_rate NUMERIC(8,3),
  duration_seconds NUMERIC(12,3),
  probe JSONB,
  downloaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_media_files_asset ON media_files (asset_id);
CREATE INDEX IF NOT EXISTS idx_media_files_sha ON media_files (sha256);
-- One stored original per checksum: duplicates point to the existing file.
CREATE UNIQUE INDEX IF NOT EXISTS uq_media_files_original_sha
  ON media_files (sha256) WHERE role = 'original';

-- ─── Copyright record: exactly one per asset ───
CREATE TABLE IF NOT EXISTS copyright_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id UUID UNIQUE NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
  status VARCHAR(40) NOT NULL DEFAULT 'discovered' CHECK (status IN (
    'discovered','unverified','research_required','pending_review',
    'approved_public_domain','approved_commercial_license','approved_with_restrictions',
    'rejected','expired_permission')),
  original_release_date DATE,
  country_of_origin VARCHAR(80),
  copyright_holder TEXT,
  registration_info TEXT,
  renewal_info TEXT,
  public_domain_basis TEXT,           -- e.g. "Published 1947 with notice, not renewed (checked CCE 1974-75)"
  license_type VARCHAR(80),
  license_url VARCHAR(500),
  source_edition TEXT,
  -- Permissions: NULL = not yet answered, true/false = reviewer's finding.
  commercial_use BOOLEAN,
  derivative_works BOOLEAN,
  public_exhibition BOOLEAN,
  streaming BOOLEAN,
  ad_supported BOOLEAN,
  geographic_restrictions TEXT,
  attribution_required BOOLEAN,
  attribution_text TEXT,
  music_rights TEXT,
  underlying_work_rights TEXT,
  restoration_rights TEXT,
  artwork_rights TEXT,
  concerns TEXT[] NOT NULL DEFAULT '{}',
  reviewer_id UUID REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  permission_expires_at DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_copyright_status ON copyright_records (status);

CREATE TABLE IF NOT EXISTS rights_evidence (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  copyright_record_id UUID NOT NULL REFERENCES copyright_records(id) ON DELETE CASCADE,
  kind VARCHAR(40) NOT NULL CHECK (kind IN (
    'source_claim','copyright_office_search','renewal_search','license_document',
    'supplier_contract','publication_proof','reference_guide','note','ai_summary')),
  title VARCHAR(300) NOT NULL,
  url VARCHAR(1000),
  body TEXT,
  file_id UUID REFERENCES media_files(id) ON DELETE SET NULL,
  -- source_claim and ai_summary never count toward approval.
  counts_as_evidence BOOLEAN NOT NULL DEFAULT true,
  added_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_rights_evidence_record ON rights_evidence (copyright_record_id);

CREATE TABLE IF NOT EXISTS license_restrictions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  copyright_record_id UUID NOT NULL REFERENCES copyright_records(id) ON DELETE CASCADE,
  territory VARCHAR(10) NOT NULL DEFAULT 'WW',   -- ISO 3166 alpha-2, or WW
  allowed BOOLEAN NOT NULL,
  platforms TEXT[] NOT NULL DEFAULT '{}',        -- empty = all platforms
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_license_restrictions_record ON license_restrictions (copyright_record_id);

CREATE TABLE IF NOT EXISTS approval_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_type VARCHAR(40) NOT NULL,     -- 'copyright', later 'production', 'publish'
  subject_id UUID NOT NULL,
  from_status VARCHAR(40),
  to_status VARCHAR(40) NOT NULL,
  decided_by UUID REFERENCES users(id) ON DELETE SET NULL,
  actor_kind VARCHAR(20) NOT NULL DEFAULT 'human' CHECK (actor_kind IN ('human','system','ai')),
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_approval_subject ON approval_records (subject_type, subject_id);

-- ─── Acquisition (download) jobs ───
CREATE TABLE IF NOT EXISTS acquisition_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id UUID NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
  source_filename VARCHAR(1000) NOT NULL,
  expected_size_bytes BIGINT,
  expected_md5 CHAR(32),
  storage_driver VARCHAR(20) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'queued' CHECK (status IN
    ('queued','scheduled','downloading','verifying','processing','paused','completed','failed','cancelled','duplicate')),
  priority SMALLINT NOT NULL DEFAULT 5,
  scheduled_for TIMESTAMPTZ,
  bytes_downloaded BIGINT NOT NULL DEFAULT 0,
  progress_pct NUMERIC(5,2) NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  result_file_id UUID REFERENCES media_files(id) ON DELETE SET NULL,
  requested_by UUID REFERENCES users(id) ON DELETE SET NULL,
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_acq_jobs_status ON acquisition_jobs (status);
CREATE INDEX IF NOT EXISTS idx_acq_jobs_asset ON acquisition_jobs (asset_id);
-- Only one live job per asset+file.
CREATE UNIQUE INDEX IF NOT EXISTS uq_acq_jobs_live
  ON acquisition_jobs (asset_id, source_filename)
  WHERE status IN ('queued','scheduled','downloading','verifying','processing','paused');

-- ─── Settings (single row) and cost ledger ───
CREATE TABLE IF NOT EXISTS factory_settings (
  id BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
  monthly_budget_cents INTEGER NOT NULL DEFAULT 5000,
  ai_budget_cents INTEGER NOT NULL DEFAULT 2000,
  storage_limit_gb INTEGER NOT NULL DEFAULT 500,
  max_download_concurrency SMALLINT NOT NULL DEFAULT 2 CHECK (max_download_concurrency BETWEEN 1 AND 8),
  max_download_gb_per_day INTEGER NOT NULL DEFAULT 50,
  pause_optional_when_over_budget BOOLEAN NOT NULL DEFAULT true,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO factory_settings (id) VALUES (true) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS processing_costs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category VARCHAR(30) NOT NULL CHECK (category IN ('ai','storage','bandwidth','compute','license')),
  provider VARCHAR(60),
  asset_id UUID REFERENCES media_assets(id) ON DELETE SET NULL,
  job_ref VARCHAR(200),
  quantity NUMERIC(14,4),
  unit VARCHAR(30),
  cost_cents NUMERIC(12,4) NOT NULL DEFAULT 0,
  is_estimate BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_processing_costs_created ON processing_costs (created_at);

-- ─── Seed: source registry ───
INSERT INTO media_sources (slug, name, adapter, base_url, search_endpoint, metadata_endpoint, download_endpoint,
  documentation_url, allowed_hosts, auth_required, api_key_ref, rate_limit_per_minute, supported_media_types,
  default_categories, rights_info_available, automated_download, manual_import, reliability_score, status, notes)
VALUES
 ('internet-archive','Internet Archive','internet_archive','https://archive.org',
  'https://archive.org/advancedsearch.php','https://archive.org/metadata/{identifier}',
  'https://archive.org/download/{identifier}/{filename}','https://archive.org/developers/',
  '{archive.org,*.archive.org}', false, NULL, 30, '{video}',
  '{feature_films,classic_tv,prelinger,animationandcartoons,silent_films,educationalfilms}',
  true, true, true, 60, 'active',
  'Upload descriptions and "public domain" keywords are claims, not evidence. Review every item.'),
 ('nasa-images','NASA Image and Video Library','nasa_images','https://images.nasa.gov',
  'https://images-api.nasa.gov/search','https://images-api.nasa.gov/asset/{nasa_id}',
  'https://images-assets.nasa.gov/video/{nasa_id}/{filename}','https://images.nasa.gov/docs/images.nasa.gov_api_docs.pdf',
  '{images-api.nasa.gov,images-assets.nasa.gov}', false, NULL, 60, '{video}',
  '{space_exploration,science}', true, true, true, 85, 'active',
  'Generally not copyrighted in the US, but third-party material and NASA logo/endorsement rules apply.'),
 ('wikimedia-commons','Wikimedia Commons','wikimedia_commons','https://commons.wikimedia.org',
  'https://commons.wikimedia.org/w/api.php','https://commons.wikimedia.org/w/api.php',
  'https://upload.wikimedia.org/','https://www.mediawiki.org/wiki/API:Main_page',
  '{commons.wikimedia.org,upload.wikimedia.org}', false, NULL, 60, '{video}',
  '{historical_documentaries,educational}', true, true, true, 80, 'active',
  'Per-file license metadata. NC/ND files are rejected for edited, ad-supported use.'),
 ('library-of-congress','Library of Congress','manual','https://www.loc.gov',
  'https://www.loc.gov/film-and-videos/?fo=json',NULL,NULL,'https://www.loc.gov/apis/json-and-yaml/',
  '{www.loc.gov,tile.loc.gov}', false, NULL, 20, '{video}', '{historical_documentaries}', true, false, true, 85, 'planned',
  'Adapter scheduled for Phase 4.'),
 ('national-archives','National Archives Catalog','manual','https://catalog.archives.gov',
  'https://catalog.archives.gov/api/v2',NULL,NULL,'https://www.archives.gov/research/catalog/help/api',
  '{catalog.archives.gov}', true, 'NARA_API_KEY', 20, '{video}', '{military_history,american_history}', true, false, true, 85, 'planned',
  'Requires an API key. Adapter scheduled for Phase 4. Check third-party restrictions per record.'),
 ('nasa-svs','NASA Scientific Visualization Studio','manual','https://svs.gsfc.nasa.gov',
  'https://svs.gsfc.nasa.gov/api/search/',NULL,NULL,'https://svs.gsfc.nasa.gov/help/',
  '{svs.gsfc.nasa.gov}', false, NULL, 30, '{video}', '{science,space_exploration}', true, false, true, 85, 'planned',
  'Adapter scheduled for Phase 4.'),
 ('blender-studio','Blender Open Movies','manual','https://studio.blender.org/films/',
  NULL,NULL,NULL,'https://studio.blender.org/films/', '{studio.blender.org,download.blender.org}', false, NULL, 10,
  '{video}', '{animation}', true, false, true, 90, 'active', 'Manual import of official downloads; keep project credits (CC-BY).'),
 ('reruncentury','RerunCentury','manual','https://www.reruncentury.com/ia/',NULL,NULL,NULL,NULL,'{}',false,NULL,0,
  '{video}','{classic_tv}',false,false,true,30,'active','Discovery index only. No automated scraping.'),
 ('public-domain-review','Public Domain Review','manual','https://publicdomainreview.org/',NULL,NULL,NULL,NULL,'{}',false,NULL,0,
  '{video}','{}',true,false,true,60,'active','Research reference. No automated scraping.'),
 ('fes-films','Film Shows Inc.','manual','https://www.fesfilms.com/',NULL,NULL,NULL,NULL,'{}',false,NULL,0,
  '{video}','{western_tv}',false,false,true,40,'active','Commercial supplier. Import purchased media with supplier documentation.'),
 ('retrotv-vault','RetroTV Vault','manual','https://www.retrotvvault.com/',NULL,NULL,NULL,NULL,'{}',false,NULL,0,
  '{video}','{classic_tv}',false,false,true,40,'active','Commercial supplier. Manual import only.'),
 ('retrofilm-vault','RetroFilm Vault','manual','https://retrofilmvault.com/',NULL,NULL,NULL,NULL,'{}',false,NULL,0,
  '{video}','{feature_films}',false,false,true,40,'active','Commercial supplier. Manual import only.')
ON CONFLICT (slug) DO NOTHING;

-- ─── Seed: preset discovery searches (candidates, not cleared content) ───
INSERT INTO discovery_searches (name, source_slug, query, collection, category, is_preset)
SELECT v.name, 'internet-archive', v.query, v.collection, v.category, true
FROM (VALUES
  -- Collections
  ('Collection: Feature Films','*','feature_films','feature_films'),
  ('Collection: Classic TV','*','classic_tv','classic_tv'),
  ('Collection: Prelinger Archives','*','prelinger','educational'),
  ('Collection: Animation & Cartoons','*','animationandcartoons','animation'),
  ('Collection: Silent Films','*','silent_films','feature_films'),
  ('Collection: Educational Films','*','educationalfilms','educational'),
  -- Western TV
  ('Bonanza','Bonanza',NULL,'western_tv'),('The Lone Ranger','"The Lone Ranger"',NULL,'western_tv'),
  ('The Cisco Kid','"The Cisco Kid"',NULL,'western_tv'),('The Roy Rogers Show','"Roy Rogers Show"',NULL,'western_tv'),
  ('Annie Oakley','"Annie Oakley"',NULL,'western_tv'),('The Range Rider','"Range Rider"',NULL,'western_tv'),
  ('Death Valley Days','"Death Valley Days"',NULL,'western_tv'),('The Adventures of Kit Carson','"Kit Carson"',NULL,'western_tv'),
  ('Buffalo Bill Jr.','"Buffalo Bill Jr"',NULL,'western_tv'),('The Gene Autry Show','"Gene Autry Show"',NULL,'western_tv'),
  ('Frontier Doctor','"Frontier Doctor"',NULL,'western_tv'),('Judge Roy Bean','"Judge Roy Bean"',NULL,'western_tv'),
  ('Sky King','"Sky King"',NULL,'western_tv'),
  -- Western movies
  ('Angel and the Badman (1947)','"Angel and the Badman"',NULL,'western_movie'),('Blue Steel (1934)','"Blue Steel" AND year:1934',NULL,'western_movie'),
  ('Riders of Destiny (1933)','"Riders of Destiny"',NULL,'western_movie'),('The Dawn Rider (1935)','"Dawn Rider"',NULL,'western_movie'),
  ('The Lucky Texan','"Lucky Texan"',NULL,'western_movie'),('Texas Terror (1935)','"Texas Terror"',NULL,'western_movie'),
  ('Paradise Canyon','"Paradise Canyon"',NULL,'western_movie'),('The Desert Trail (1935)','"Desert Trail"',NULL,'western_movie'),
  ('Winds of the Wasteland','"Winds of the Wasteland"',NULL,'western_movie'),('West of the Divide','"West of the Divide"',NULL,'western_movie'),
  ('Billy the Kid Returns','"Billy the Kid Returns"',NULL,'western_movie'),('Young Bill Hickok','"Young Bill Hickok"',NULL,'western_movie'),
  ('Actor: John Wayne westerns','"John Wayne" AND western',NULL,'western_movie'),('Actor: Roy Rogers westerns','"Roy Rogers" AND western',NULL,'western_movie'),
  ('Actor: Gene Autry westerns','"Gene Autry" AND western',NULL,'western_movie'),
  -- Classic TV
  ('The Beverly Hillbillies','"Beverly Hillbillies"',NULL,'classic_tv'),('The Lucy Show','"The Lucy Show"',NULL,'classic_tv'),
  ('The Andy Griffith Show','"Andy Griffith"',NULL,'classic_tv'),('Petticoat Junction','"Petticoat Junction"',NULL,'classic_tv'),
  ('The Dick Van Dyke Show','"Dick Van Dyke Show"',NULL,'classic_tv'),('Dragnet','Dragnet',NULL,'classic_tv'),
  ('Sherlock Holmes (1954)','"Sherlock Holmes" AND year:1954',NULL,'classic_tv'),('The Adventures of Robin Hood (1955)','"Adventures of Robin Hood"',NULL,'classic_tv'),
  ('The Jack Benny Program','"Jack Benny"',NULL,'classic_tv'),('The George Burns and Gracie Allen Show','"Burns and Allen"',NULL,'classic_tv'),
  ('The Life of Riley','"Life of Riley"',NULL,'classic_tv'),('My Little Margie','"My Little Margie"',NULL,'classic_tv'),
  ('One Step Beyond','"One Step Beyond"',NULL,'classic_tv'),('Racket Squad','"Racket Squad"',NULL,'classic_tv'),
  ('Decoy (1957)','Decoy AND year:1957',NULL,'classic_tv'),
  -- Faith & family
  ('The King of Kings (1927)','"King of Kings" AND year:1927',NULL,'faith_family'),('The Ten Commandments (1923)','"Ten Commandments" AND year:1923',NULL,'faith_family'),
  ('Ben-Hur (1925)','"Ben-Hur" AND year:1925',NULL,'faith_family'),('From the Manger to the Cross','"From the Manger to the Cross"',NULL,'faith_family'),
  ('The Little Princess (1939)','"Little Princess" AND year:1939',NULL,'faith_family'),('The Great Rupert','"Great Rupert"',NULL,'faith_family'),
  ('Scrooge (1935)','Scrooge AND year:1935',NULL,'faith_family'),
  -- Documentaries
  ('The Negro Soldier (1944)','"Negro Soldier"',NULL,'documentary'),('The Memphis Belle (1944)','"Memphis Belle" AND year:1944',NULL,'documentary'),
  ('Let There Be Light (1946)','"Let There Be Light" AND year:1946',NULL,'documentary'),('The Battle of Midway (1942)','"Battle of Midway" AND year:1942',NULL,'documentary'),
  ('The River (1938)','"The River" AND year:1938',NULL,'documentary'),('The Plow That Broke the Plains','"Plow That Broke the Plains"',NULL,'documentary'),
  ('NASA documentaries','NASA AND documentary',NULL,'documentary'),('American history documentaries','"American history" AND documentary',NULL,'documentary')
) AS v(name, query, collection, category)
ON CONFLICT (source_slug, name) DO NOTHING;

INSERT INTO discovery_searches (name, source_slug, query, category, is_preset) VALUES
  ('Apollo mission video','nasa-images','apollo','space_exploration',true),
  ('NASA educational video','nasa-images','education','science',true),
  ('Historical documentary video','wikimedia-commons','documentary film','historical_documentaries',true)
ON CONFLICT (source_slug, name) DO NOTHING;
