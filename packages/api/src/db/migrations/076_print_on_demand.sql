-- Print on demand (Printify): a seller connects their Printify account, their
-- Printify products come into Haggle TV, and paid orders go back to Printify
-- to be printed and shipped (tracking comes back by webhook).
CREATE TABLE IF NOT EXISTS pod_connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider VARCHAR(20) NOT NULL DEFAULT 'printify' CHECK (provider IN ('printify')),
  -- The seller's personal access token and our webhook secret, sealed (utils/secretBox).
  token_sealed TEXT NOT NULL,
  webhook_secret_sealed TEXT,
  shop_id VARCHAR(40) NOT NULL,
  shop_title VARCHAR(200),
  -- What the buyer pays for shipping on each item (the seller pays Printify its own rate).
  default_shipping_cents INTEGER NOT NULL DEFAULT 499 CHECK (default_shipping_cents >= 0),
  status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'error', 'disconnected')),
  last_error TEXT,
  last_synced_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (seller_id, provider)
);

ALTER TABLE products ADD COLUMN IF NOT EXISTS pod_connection_id UUID REFERENCES pod_connections(id) ON DELETE SET NULL;
ALTER TABLE products ADD COLUMN IF NOT EXISTS pod_product_id VARCHAR(40);
CREATE UNIQUE INDEX IF NOT EXISTS idx_products_pod ON products (pod_connection_id, pod_product_id) WHERE pod_product_id IS NOT NULL;

ALTER TABLE product_variants ADD COLUMN IF NOT EXISTS pod_variant_id VARCHAR(40);
ALTER TABLE product_variants ADD COLUMN IF NOT EXISTS is_enabled BOOLEAN NOT NULL DEFAULT TRUE;
-- Display order (sizes small to large, as the print provider lists them).
ALTER TABLE product_variants ADD COLUMN IF NOT EXISTS position INTEGER;

-- The Printify order made for a paid Haggle TV order.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS pod_order_id VARCHAR(40);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS pod_status VARCHAR(40);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS pod_error TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS pod_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS pod_checked_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_orders_pod ON orders (pod_order_id) WHERE pod_order_id IS NOT NULL;
