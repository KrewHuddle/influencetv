-- Automatic product cards: every show carries product cards at natural
-- moments (on demand, live channels, TV). Sellers pay to promote a product
-- into those cards per 1,000 card views; unsold cards show house products.
-- The channel whose show carried a paid card gets the usual ad share.

-- Creators can turn automatic cards off for a show (or a standalone video).
ALTER TABLE shows  ADD COLUMN IF NOT EXISTS product_cards_off BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE videos ADD COLUMN IF NOT EXISTS product_cards_off BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS product_promotions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  name VARCHAR(200) NOT NULL,
  target VARCHAR(10) NOT NULL CHECK (target IN ('network', 'channel', 'show')),
  channel_id UUID REFERENCES channels(id) ON DELETE SET NULL,
  show_id UUID REFERENCES shows(id) ON DELETE SET NULL,
  cpm_cents INTEGER NOT NULL,
  paid_cents INTEGER NOT NULL DEFAULT 0,
  refunded_cents INTEGER NOT NULL DEFAULT 0,
  -- Spend is counted in thousandths of a cent (one view costs cpm_cents of these).
  spent_millicents BIGINT NOT NULL DEFAULT 0,
  -- Spend already turned into creator shares (ad_invoices kind 'product_cards').
  settled_cents INTEGER NOT NULL DEFAULT 0,
  settled_until TIMESTAMPTZ,
  views INTEGER NOT NULL DEFAULT 0,
  clicks INTEGER NOT NULL DEFAULT 0,
  -- awaiting_payment → active ⇄ paused → ended (budget used up or stopped)
  status VARCHAR(20) NOT NULL DEFAULT 'awaiting_payment',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_product_promotions_live ON product_promotions (status, target);
CREATE INDEX IF NOT EXISTS idx_product_promotions_seller ON product_promotions (seller_id, created_at DESC);

CREATE TABLE IF NOT EXISTS product_promotion_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  promotion_id UUID NOT NULL REFERENCES product_promotions(id) ON DELETE CASCADE,
  amount_cents INTEGER NOT NULL,
  status VARCHAR(12) NOT NULL DEFAULT 'pending',
  stripe_checkout_session_id VARCHAR(255),
  stripe_payment_intent_id VARCHAR(255),
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- One row per card a viewer actually saw (deduplicated per viewer, video and
-- product for six hours). channel_id is the channel credited for the view.
CREATE TABLE IF NOT EXISTS product_card_views (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  promotion_id UUID REFERENCES product_promotions(id) ON DELETE SET NULL,
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  video_id UUID REFERENCES videos(id) ON DELETE SET NULL,
  channel_id UUID REFERENCES channels(id) ON DELETE SET NULL,
  context VARCHAR(10) NOT NULL,
  platform VARCHAR(20),
  cost_millicents INTEGER NOT NULL DEFAULT 0,
  clicked BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_product_card_views_promo ON product_card_views (promotion_id, created_at);
CREATE INDEX IF NOT EXISTS idx_product_card_views_created ON product_card_views (created_at);

-- Product-card earnings are logged with the other ad money so channels are
-- paid their share the usual way; they have no advertiser record.
ALTER TABLE ad_invoices ALTER COLUMN advertiser_id DROP NOT NULL;

-- Promoted-product money is paid out to channels through ad invoices too.
ALTER TABLE ad_invoices DROP CONSTRAINT IF EXISTS ad_invoices_kind_check;
ALTER TABLE ad_invoices ADD CONSTRAINT ad_invoices_kind_check
  CHECK (kind IN ('sponsorship', 'campaign', 'product_cards'));
