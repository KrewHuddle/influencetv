-- White-label. Both are add-ons for a channel on the network.
--   Embed ($299/mo): the channel's player and library on the owner's own
--   website, shown only on the web addresses (domains) they list.
--   Branded apps ($799/mo + $2,500 setup): the network team builds apps under
--   the owner's brand; each order is tracked here.

CREATE TABLE IF NOT EXISTS channel_embeds (
  channel_id UUID PRIMARY KEY REFERENCES channels(id) ON DELETE CASCADE,
  -- Stripe's subscription status: active, past_due, canceled…; NULL before paying.
  status VARCHAR(30),
  stripe_subscription_id VARCHAR(255) UNIQUE,
  -- Where the embed may appear: bare host names, e.g. 'gracekitchen.com'
  -- (its subdomains are allowed too).
  allowed_domains TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS branded_app_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id UUID NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  app_name VARCHAR(100) NOT NULL,
  platforms TEXT[] NOT NULL,              -- fire_tv, roku, ios, android
  notes VARCHAR(2000),
  status VARCHAR(30) NOT NULL DEFAULT 'awaiting_payment'
    CHECK (status IN ('awaiting_payment', 'paid', 'building', 'in_review', 'live', 'canceled')),
  -- The network team's note to the customer about where things stand.
  status_note VARCHAR(2000),
  subscription_status VARCHAR(30),
  stripe_checkout_session_id VARCHAR(255) UNIQUE,
  stripe_subscription_id VARCHAR(255) UNIQUE,
  paid_at TIMESTAMPTZ,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_branded_app_orders_channel ON branded_app_orders (channel_id);
