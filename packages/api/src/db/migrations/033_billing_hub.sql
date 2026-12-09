-- Admin billing hub: free comps for channels, and refunds that follow through
-- to the channels' ad-revenue shares.

-- A channel given a paid plan for free. While it lasts the channel is on that
-- plan with no Stripe subscription; NULL comp_until means until it is ended.
ALTER TABLE channels
  ADD COLUMN IF NOT EXISTS comp_plan VARCHAR(20),
  ADD COLUMN IF NOT EXISTS comp_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS comp_note VARCHAR(1000),
  ADD COLUMN IF NOT EXISTS comp_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS comp_at TIMESTAMPTZ;
ALTER TABLE channels DROP CONSTRAINT IF EXISTS channels_comp_plan_check;
ALTER TABLE channels ADD CONSTRAINT channels_comp_plan_check
  CHECK (comp_plan IS NULL OR comp_plan IN ('pro', 'plus'));

-- How much of an ad invoice has been refunded. A fully refunded invoice is
-- 'refunded', so its channel shares are no longer owed.
ALTER TABLE ad_invoices ADD COLUMN IF NOT EXISTS amount_refunded_cents INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ad_invoices DROP CONSTRAINT IF EXISTS ad_invoices_status_check;
ALTER TABLE ad_invoices ADD CONSTRAINT ad_invoices_status_check
  CHECK (status IN ('sent', 'paid', 'void', 'refunded'));

-- A share already paid to a channel and then refunded is taken back from the
-- channel's payout account (a Stripe transfer reversal).
ALTER TABLE channel_payout_items ADD COLUMN IF NOT EXISTS reversed_cents INTEGER NOT NULL DEFAULT 0;
