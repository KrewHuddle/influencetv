-- Haggle TV: outside sellers, affiliate products, order attribution and refunds.

-- Seller signup: anyone can apply; the network approves before they can list.
ALTER TABLE users ADD COLUMN IF NOT EXISTS seller_status VARCHAR(20) NOT NULL DEFAULT 'none';
ALTER TABLE users ADD COLUMN IF NOT EXISTS seller_business_name VARCHAR(200);
ALTER TABLE users ADD COLUMN IF NOT EXISTS seller_about TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS seller_applied_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS seller_reviewed_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS seller_review_note TEXT;
CREATE INDEX IF NOT EXISTS idx_users_seller_status ON users (seller_status) WHERE seller_status <> 'none';
-- Existing sellers keep selling.
UPDATE users SET seller_status = 'approved' WHERE role = 'seller' AND seller_status = 'none';

-- Affiliate products: shown in videos like any product, but bought at the
-- retailer through a tracked link; the network earns the retailer's commission.
ALTER TABLE products ADD COLUMN IF NOT EXISTS kind VARCHAR(20) NOT NULL DEFAULT 'sold';
ALTER TABLE products ADD COLUMN IF NOT EXISTS affiliate_url TEXT;
ALTER TABLE products ADD COLUMN IF NOT EXISTS affiliate_network VARCHAR(60);
ALTER TABLE products ADD COLUMN IF NOT EXISTS click_count INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS affiliate_clicks (
  id BIGSERIAL PRIMARY KEY,
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  video_id UUID REFERENCES videos(id) ON DELETE SET NULL,
  channel_id UUID REFERENCES channels(id) ON DELETE SET NULL,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  source VARCHAR(30) NOT NULL DEFAULT 'web',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_affiliate_clicks_product ON affiliate_clicks (product_id, created_at);
CREATE INDEX IF NOT EXISTS idx_affiliate_clicks_video ON affiliate_clicks (video_id);

-- Which video or channel sold the order (QR on TV, shop panel, etc.).
ALTER TABLE orders ADD COLUMN IF NOT EXISTS source_video_id UUID REFERENCES videos(id) ON DELETE SET NULL;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS source_channel_id UUID REFERENCES channels(id) ON DELETE SET NULL;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS refunded_cents INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS refund_reason TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS refunded_at TIMESTAMPTZ;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_orders_source_video ON orders (source_video_id);
