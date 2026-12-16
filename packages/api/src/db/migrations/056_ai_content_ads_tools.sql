-- Tools that let an assistant add videos and prepare ad sales, with a person
-- deciding what goes public and what gets billed.

-- ── Releases ──
ALTER TABLE videos
  -- TRUE: don't go public when processing finishes; wait to be released.
  ADD COLUMN IF NOT EXISTS hold_release BOOLEAN NOT NULL DEFAULT FALSE,
  -- When to release it. NULL while held: waits for a person (or assistant) to say so.
  ADD COLUMN IF NOT EXISTS release_at TIMESTAMPTZ,
  -- Imported from this Google Drive file.
  ADD COLUMN IF NOT EXISTS drive_file_id VARCHAR(128),
  ADD COLUMN IF NOT EXISTS import_error VARCHAR(500);
CREATE INDEX IF NOT EXISTS idx_videos_drive_file ON videos (drive_file_id) WHERE drive_file_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_videos_release ON videos (release_at) WHERE hold_release;

-- A held video can't become 'ready' by any path (the processing worker runs on
-- another server and may still be on older code). Releasing clears hold_release.
CREATE OR REPLACE FUNCTION videos_hold_release() RETURNS trigger AS $$
BEGIN
  IF NEW.hold_release AND NEW.status = 'ready' THEN
    NEW.status := 'scheduled';
    NEW.published_at := NULL;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_videos_hold_release ON videos;
CREATE TRIGGER trg_videos_hold_release BEFORE INSERT OR UPDATE ON videos
  FOR EACH ROW EXECUTE FUNCTION videos_hold_release();

-- ── What an access key may do over MCP ──
-- Keys made before this keep exactly what they had: scheduling.
ALTER TABLE ai_access_keys
  ADD COLUMN IF NOT EXISTS areas TEXT[] NOT NULL DEFAULT '{schedule}'
    CHECK (areas <@ ARRAY['schedule', 'content', 'ads']::text[] AND cardinality(areas) > 0);

-- ── Invoices prepared for a person to send ──
CREATE TABLE IF NOT EXISTS ad_invoice_drafts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind VARCHAR(20) NOT NULL CHECK (kind IN ('sponsorship', 'campaign')),
  ref_id UUID NOT NULL,                  -- sponsorships.id or ad_campaigns.id
  month CHAR(7) NOT NULL DEFAULT '',     -- monthly sponsorships: YYYY-MM
  note VARCHAR(500),
  status VARCHAR(20) NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'sent', 'dismissed')),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_ad_invoice_drafts_waiting
  ON ad_invoice_drafts (kind, ref_id, month) WHERE status = 'waiting';
