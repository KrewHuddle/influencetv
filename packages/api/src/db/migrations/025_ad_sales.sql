-- Ad sales: advertisers, flat sponsorships, invoices, and the channel's share.

-- Channels that pay to be on the platform keep a bigger share of ad money.
ALTER TABLE channels
  ADD COLUMN IF NOT EXISTS is_paying BOOLEAN NOT NULL DEFAULT false,
  -- Per-channel override; NULL means the default for its plan (50 paying, 40 not).
  ADD COLUMN IF NOT EXISTS ad_share_percent INTEGER
    CHECK (ad_share_percent IS NULL OR ad_share_percent BETWEEN 0 AND 100);

CREATE TABLE IF NOT EXISTS advertisers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(255) NOT NULL,
  contact_name VARCHAR(255),
  email VARCHAR(255) NOT NULL,
  phone VARCHAR(50),
  -- NULL: a network advertiser. Set: brought in by (and visible to) that channel.
  channel_id UUID REFERENCES channels(id) ON DELETE SET NULL,
  stripe_customer_id VARCHAR(255),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_advertisers_channel ON advertisers (channel_id);

-- Pay-per-view campaigns gain an advertiser, an optional channel, and a
-- running count of what has already been invoiced.
ALTER TABLE ad_campaigns
  ADD COLUMN IF NOT EXISTS advertiser_id UUID REFERENCES advertisers(id) ON DELETE SET NULL,
  -- NULL: airs on every channel. Set: airs on that channel only.
  ADD COLUMN IF NOT EXISTS channel_id UUID REFERENCES channels(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS impressions_billed INTEGER NOT NULL DEFAULT 0,
  -- A sponsor's spot: airs first in a break and is never billed per view.
  ADD COLUMN IF NOT EXISTS is_sponsor_spot BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS idx_ad_campaigns_channel ON ad_campaigns (channel_id);

CREATE TABLE IF NOT EXISTS sponsorships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  advertiser_id UUID NOT NULL REFERENCES advertisers(id) ON DELETE RESTRICT,
  -- NULL: sponsors the whole network. Set: sponsors that channel.
  channel_id UUID REFERENCES channels(id) ON DELETE CASCADE,
  title VARCHAR(255) NOT NULL,           -- "Good Morning Dreamers, presented by …"
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  billing VARCHAR(20) NOT NULL DEFAULT 'one_time' CHECK (billing IN ('one_time', 'monthly')),
  start_date DATE NOT NULL,
  end_date DATE,
  -- The sponsor's spot, aired through this zero-rate campaign (optional).
  campaign_id UUID REFERENCES ad_campaigns(id) ON DELETE SET NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_sponsorships_channel ON sponsorships (channel_id);

CREATE TABLE IF NOT EXISTS ad_invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  advertiser_id UUID NOT NULL REFERENCES advertisers(id) ON DELETE RESTRICT,
  kind VARCHAR(20) NOT NULL CHECK (kind IN ('sponsorship', 'campaign')),
  ref_id UUID NOT NULL,                  -- sponsorships.id or ad_campaigns.id
  -- Who sees it in their studio: the channel the deal belongs to, if any.
  channel_id UUID REFERENCES channels(id) ON DELETE SET NULL,
  description VARCHAR(500) NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  -- What each channel is owed once this is paid: [{channelId, percent, cents}].
  channel_shares JSONB NOT NULL DEFAULT '[]',
  impressions INTEGER,                   -- campaigns: views this invoice covers
  period_start DATE,
  period_end DATE,
  status VARCHAR(20) NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'paid', 'void')),
  stripe_invoice_id VARCHAR(255) UNIQUE,
  hosted_url VARCHAR(1000),
  due_date DATE,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  paid_at TIMESTAMPTZ,
  -- When the network paid the channels their share of this invoice.
  shares_paid_out_at TIMESTAMPTZ,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ad_invoices_channel ON ad_invoices (channel_id);
CREATE INDEX IF NOT EXISTS idx_ad_invoices_ref ON ad_invoices (kind, ref_id);
