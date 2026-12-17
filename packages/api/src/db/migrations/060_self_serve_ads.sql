-- Advertiser self sign-up: an account, prepaid campaigns they set up
-- themselves, aimed at the network, one channel or one show, and reviewed by
-- the network before they air.

ALTER TABLE advertisers ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES users(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_advertisers_user ON advertisers (user_id) WHERE user_id IS NOT NULL;

ALTER TABLE ad_campaigns ADD COLUMN IF NOT EXISTS show_id UUID REFERENCES shows(id) ON DELETE CASCADE;
-- Only approved campaigns air. Campaigns made before self sign-up are approved.
-- awaiting_payment → pending (paid, waiting for review) → approved | rejected
ALTER TABLE ad_campaigns ADD COLUMN IF NOT EXISTS review_status VARCHAR(20) NOT NULL DEFAULT 'approved';
ALTER TABLE ad_campaigns ADD COLUMN IF NOT EXISTS review_note TEXT;
ALTER TABLE ad_campaigns ADD COLUMN IF NOT EXISTS self_serve BOOLEAN NOT NULL DEFAULT FALSE;
-- Prepaid campaigns: what has been paid in (budget_cents is what may be spent).
ALTER TABLE ad_campaigns ADD COLUMN IF NOT EXISTS paid_cents INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ad_campaigns ADD COLUMN IF NOT EXISTS refunded_cents INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ad_campaigns ADD COLUMN IF NOT EXISTS campaign_name VARCHAR(200);
CREATE INDEX IF NOT EXISTS idx_ad_campaigns_review ON ad_campaigns (review_status) WHERE self_serve;

CREATE TABLE IF NOT EXISTS ad_campaign_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id UUID NOT NULL REFERENCES ad_campaigns(id) ON DELETE CASCADE,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  stripe_checkout_session_id VARCHAR(255) UNIQUE,
  stripe_payment_intent_id VARCHAR(255),
  status VARCHAR(20) NOT NULL DEFAULT 'pending', -- pending | paid | refunded
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ad_campaign_payments_campaign ON ad_campaign_payments (campaign_id);
