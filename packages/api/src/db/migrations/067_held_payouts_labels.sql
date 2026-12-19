-- Pay sellers after delivery (like Whatnot): the buyer's payment is held by
-- the network and sent to the seller when the package is delivered (tracking),
-- the buyer confirms it arrived, or 7 days after it shipped.
-- payout_status: NULL = older order paid straight to the seller.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS payout_status VARCHAR(16);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS payout_transfer_id VARCHAR(100);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS payout_released_at TIMESTAMPTZ;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS payout_cents INTEGER;
CREATE INDEX IF NOT EXISTS idx_orders_payout_held ON orders (payout_status) WHERE payout_status = 'held';

-- Prepaid shipping labels (Shippo): the label's cost comes out of the held payout.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS label_cost_cents INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS label_url VARCHAR(1000);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS shippo_transaction_id VARCHAR(100);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS tracking_status VARCHAR(40);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS tracking_checked_at TIMESTAMPTZ;

-- Where a seller ships from (the label's return address).
ALTER TABLE users ADD COLUMN IF NOT EXISTS ship_from_address JSONB;
