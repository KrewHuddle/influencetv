-- "Get your content on Influence TV": people send in a film, show or series
-- without starting a channel. It stays hidden until the network approves it.

ALTER TABLE videos ADD COLUMN IF NOT EXISTS held_for_review BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS content_submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('film', 'series', 'show', 'short', 'other')),
  title TEXT NOT NULL,
  description TEXT,
  credit TEXT,                       -- name or company to credit
  video_ids UUID[] NOT NULL DEFAULT '{}',
  youtube_ids TEXT[] NOT NULL DEFAULT '{}',
  revenue_share_percent INTEGER NOT NULL DEFAULT 40,
  agreement_version TEXT NOT NULL,
  agreed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined')),
  review_note TEXT,
  reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_content_submissions_status ON content_submissions (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_content_submissions_user ON content_submissions (user_id, created_at DESC);
