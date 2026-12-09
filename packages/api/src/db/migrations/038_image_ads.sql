-- Image ads on the website: banners in fixed spots, and sponsor logos.
--   leaderboard   728×90 on computers (with a 320×50 version for phones):
--                 top of On Demand, channel and show pages
--   rectangle     300×250: beside or under the video on watch pages, and
--                 between rows on On Demand
--   billboard     970×250: the home page (the network presenting sponsor)
--   sponsor_logo  600×200, transparent PNG: "Presented by" on a channel or
--                 show page
-- Never on Transit TV or in the TV apps.
CREATE TABLE IF NOT EXISTS ad_images (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  advertiser_id UUID NOT NULL REFERENCES advertisers(id) ON DELETE CASCADE,
  -- A sponsor's logo or banner can belong to its sponsorship (ends with it).
  sponsorship_id UUID REFERENCES sponsorships(id) ON DELETE SET NULL,
  placement VARCHAR(20) NOT NULL
    CHECK (placement IN ('leaderboard', 'rectangle', 'billboard', 'sponsor_logo')),
  -- NULL: across the network. Set: only on that channel's pages.
  channel_id UUID REFERENCES channels(id) ON DELETE CASCADE,
  image_url VARCHAR(1000) NOT NULL,
  mobile_image_url VARCHAR(1000),          -- leaderboard on phones (320×50)
  click_url VARCHAR(1000),                  -- where a click goes (https), optional for logos
  alt_text VARCHAR(200) NOT NULL,
  start_date DATE,
  end_date DATE,
  is_active BOOLEAN NOT NULL DEFAULT true,
  impressions INTEGER NOT NULL DEFAULT 0,
  clicks INTEGER NOT NULL DEFAULT 0,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ad_images_live ON ad_images (placement, is_active);
CREATE INDEX IF NOT EXISTS idx_ad_images_advertiser ON ad_images (advertiser_id);
