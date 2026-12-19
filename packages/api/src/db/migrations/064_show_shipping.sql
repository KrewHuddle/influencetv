-- Combined shipping for live shows (like Whatnot): a buyer's wins and live
-- purchases from one seller in one show ship together and pay shipping once.
-- Sellers choose per show: bundle (default), a cap, or free shipping.

ALTER TABLE users ADD COLUMN IF NOT EXISTS show_shipping_mode VARCHAR(16) NOT NULL DEFAULT 'bundle';
ALTER TABLE users ADD COLUMN IF NOT EXISTS show_shipping_cap_cents INTEGER;

ALTER TABLE live_shops ADD COLUMN IF NOT EXISTS shipping_mode VARCHAR(16);
ALTER TABLE live_shops ADD COLUMN IF NOT EXISTS shipping_cap_cents INTEGER;

-- Orders that ship in one box share a group.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS shipment_group VARCHAR(120);
CREATE INDEX IF NOT EXISTS idx_orders_shipment_group ON orders (seller_id, buyer_id, shipment_group)
  WHERE shipment_group IS NOT NULL;

-- Kept on the auction so a retried charge lands in the same shipment.
ALTER TABLE haggle_auctions ADD COLUMN IF NOT EXISTS shipment_group VARCHAR(120);
