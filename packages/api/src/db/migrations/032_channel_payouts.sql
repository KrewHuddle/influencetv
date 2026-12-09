-- Automatic channel payouts: each channel's share of paid ad invoices is sent
-- to its Stripe payout account once a month.

CREATE TABLE IF NOT EXISTS channel_payouts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id UUID NOT NULL REFERENCES channels(id) ON DELETE RESTRICT,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  -- 'sending' while the transfer is being made; 'paid' when Stripe accepted
  -- it; 'failed' if it didn't (its earnings go back to owed).
  status VARCHAR(20) NOT NULL DEFAULT 'sending' CHECK (status IN ('sending', 'paid', 'failed')),
  stripe_transfer_id VARCHAR(255) UNIQUE,
  failure_reason VARCHAR(500),
  run_month VARCHAR(7),                    -- YYYY-MM of the monthly run, if any
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,  -- NULL: the monthly run
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  paid_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_channel_payouts_channel ON channel_payouts (channel_id, created_at DESC);

-- Which invoice shares each payout covered. One row per (invoice, channel):
-- a share is paid at most once.
CREATE TABLE IF NOT EXISTS channel_payout_items (
  payout_id UUID NOT NULL REFERENCES channel_payouts(id) ON DELETE CASCADE,
  invoice_id UUID NOT NULL REFERENCES ad_invoices(id) ON DELETE RESTRICT,
  channel_id UUID NOT NULL REFERENCES channels(id) ON DELETE RESTRICT,
  cents INTEGER NOT NULL CHECK (cents > 0),
  PRIMARY KEY (invoice_id, channel_id)
);
CREATE INDEX IF NOT EXISTS idx_channel_payout_items_payout ON channel_payout_items (payout_id);

-- Each share is sent as its own transfer, tied to the advertiser's payment
-- (Stripe's source_transaction), so it doesn't depend on the platform balance
-- that is paid out to the network's bank every day.
ALTER TABLE channel_payout_items ADD COLUMN IF NOT EXISTS stripe_transfer_id VARCHAR(255);
ALTER TABLE ad_invoices ADD COLUMN IF NOT EXISTS stripe_charge_id VARCHAR(255);
