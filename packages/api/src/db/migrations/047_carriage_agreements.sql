-- Signed acceptances of the Non-Exclusive Carriage Agreement and the Morality
-- & Content Standards (channels and content submissions).
CREATE TABLE IF NOT EXISTS agreement_acceptances (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel_id UUID REFERENCES channels(id) ON DELETE SET NULL,
  submission_id UUID REFERENCES content_submissions(id) ON DELETE SET NULL,
  agreement TEXT NOT NULL,
  version TEXT NOT NULL,
  signer_name TEXT NOT NULL,
  organization TEXT,
  ip TEXT,
  user_agent TEXT,
  accepted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_agreement_acceptances_channel ON agreement_acceptances (channel_id, accepted_at DESC);
CREATE INDEX IF NOT EXISTS idx_agreement_acceptances_user ON agreement_acceptances (user_id, accepted_at DESC);

ALTER TABLE channels ALTER COLUMN agreement_version TYPE VARCHAR(32);
ALTER TABLE content_submissions ADD COLUMN IF NOT EXISTS signer_name TEXT;
