-- Shipping for Haggle TV: a buyer's saved address, a flat shipping price per
-- product, and the shipping charged on each order.
ALTER TABLE users ADD COLUMN IF NOT EXISTS shipping_address JSONB;
ALTER TABLE products ADD COLUMN IF NOT EXISTS shipping_cents INTEGER NOT NULL DEFAULT 0 CHECK (shipping_cents >= 0);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS shipping_cents INTEGER NOT NULL DEFAULT 0;
ALTER TABLE haggle_auctions ADD COLUMN IF NOT EXISTS shipping_cents INTEGER NOT NULL DEFAULT 0;
