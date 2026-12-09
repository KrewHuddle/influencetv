-- Pricing: channel plans, self-serve ad orders, and white-label requests.

-- A channel's plan. 'partner' is free; 'pro' and 'plus' are paid monthly
-- through Stripe and make the channel a paying one (bigger ad share).
ALTER TABLE channels
  ADD COLUMN IF NOT EXISTS plan VARCHAR(20) NOT NULL DEFAULT 'partner',
  ADD COLUMN IF NOT EXISTS plan_status VARCHAR(30),
  ADD COLUMN IF NOT EXISTS stripe_customer_id VARCHAR(255),
  ADD COLUMN IF NOT EXISTS stripe_subscription_id VARCHAR(255);
ALTER TABLE channels DROP CONSTRAINT IF EXISTS channels_plan_check;
ALTER TABLE channels ADD CONSTRAINT channels_plan_check CHECK (plan IN ('partner', 'pro', 'plus'));

-- A self-serve sponsorship bills monthly through its own Stripe subscription.
ALTER TABLE sponsorships
  ADD COLUMN IF NOT EXISTS package VARCHAR(20),
  ADD COLUMN IF NOT EXISTS stripe_subscription_id VARCHAR(255);

-- What an advertiser bought from the Advertise page. Paid orders show up for
-- the network team, who attach the advertiser's spot.
CREATE TABLE IF NOT EXISTS ad_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  package VARCHAR(20) NOT NULL CHECK (package IN ('show', 'channel', 'network', 'views')),
  channel_id UUID REFERENCES channels(id) ON DELETE SET NULL,
  show_name VARCHAR(255),
  impressions INTEGER,                       -- 'views' orders: views bought
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  business_name VARCHAR(255) NOT NULL,
  contact_name VARCHAR(255),
  email VARCHAR(255) NOT NULL,
  phone VARCHAR(50),
  notes VARCHAR(2000),
  status VARCHAR(20) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'paid', 'cancelled', 'set_up')),
  advertiser_id UUID REFERENCES advertisers(id) ON DELETE SET NULL,
  sponsorship_id UUID REFERENCES sponsorships(id) ON DELETE SET NULL,
  stripe_checkout_session_id VARCHAR(255) UNIQUE,
  stripe_subscription_id VARCHAR(255),
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ad_orders_status ON ad_orders (status, created_at DESC);

-- Requests from the Partners page: a channel on the network, or Influence TV's
-- back end under someone's own brand.
CREATE TABLE IF NOT EXISTS whitelabel_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tier VARCHAR(20) NOT NULL CHECK (tier IN ('channel', 'embed', 'apps')),
  name VARCHAR(255) NOT NULL,
  email VARCHAR(255) NOT NULL,
  organization VARCHAR(255),
  website VARCHAR(500),
  message VARCHAR(2000),
  status VARCHAR(20) NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'contacted', 'closed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
