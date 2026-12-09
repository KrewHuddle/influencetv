-- Channel onboarding, payouts, and suspension.

ALTER TABLE channels
  -- 'draft': being set up by its team; 'submitted': waiting for the network's
  -- review; 'approved': public. Existing channels are already public.
  ADD COLUMN IF NOT EXISTS review_status VARCHAR(20) NOT NULL DEFAULT 'approved',
  ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ,
  -- The owner kept the free plan on purpose (setup step done).
  ADD COLUMN IF NOT EXISTS plan_confirmed_at TIMESTAMPTZ,
  -- The channel's own Stripe payout account (Express).
  ADD COLUMN IF NOT EXISTS stripe_account_id VARCHAR(255),
  ADD COLUMN IF NOT EXISTS payouts_enabled BOOLEAN NOT NULL DEFAULT false,
  -- Channel partner agreement.
  ADD COLUMN IF NOT EXISTS agreement_version VARCHAR(20),
  ADD COLUMN IF NOT EXISTS agreement_accepted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS agreement_accepted_by UUID REFERENCES users(id) ON DELETE SET NULL,
  -- Suspension: off the air everywhere, studio read-only, payouts held.
  ADD COLUMN IF NOT EXISTS suspended_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS suspension_reason VARCHAR(20),
  ADD COLUMN IF NOT EXISTS suspension_note VARCHAR(1000),
  ADD COLUMN IF NOT EXISTS suspended_by UUID REFERENCES users(id) ON DELETE SET NULL,
  -- When a paid plan's payment first failed (cleared when it's paid).
  ADD COLUMN IF NOT EXISTS payment_failed_at TIMESTAMPTZ;

ALTER TABLE channels DROP CONSTRAINT IF EXISTS channels_review_status_check;
ALTER TABLE channels ADD CONSTRAINT channels_review_status_check
  CHECK (review_status IN ('draft', 'submitted', 'approved'));
ALTER TABLE channels DROP CONSTRAINT IF EXISTS channels_suspension_reason_check;
ALTER TABLE channels ADD CONSTRAINT channels_suspension_reason_check
  CHECK (suspension_reason IS NULL OR suspension_reason IN ('non_payment', 'content', 'terms', 'other'));
CREATE INDEX IF NOT EXISTS idx_channels_public ON channels (review_status) WHERE suspended_at IS NULL;

-- Applications from the Partners page can be approved or declined.
ALTER TABLE whitelabel_requests DROP CONSTRAINT IF EXISTS whitelabel_requests_status_check;
ALTER TABLE whitelabel_requests ADD CONSTRAINT whitelabel_requests_status_check
  CHECK (status IN ('new', 'contacted', 'closed', 'approved', 'declined'));
ALTER TABLE whitelabel_requests
  ADD COLUMN IF NOT EXISTS channel_id UUID REFERENCES channels(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS decision_note VARCHAR(1000),
  ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;

-- Network-wide settings the admin can change.
CREATE TABLE IF NOT EXISTS network_settings (
  key VARCHAR(100) PRIMARY KEY,
  value VARCHAR(1000) NOT NULL,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- What happens to a paid channel 7 days after its payment fails:
-- 'downgrade' (back to the free Partner plan, stays on the air) or 'suspend'.
INSERT INTO network_settings (key, value) VALUES ('non_payment_action', 'downgrade')
  ON CONFLICT (key) DO NOTHING;
