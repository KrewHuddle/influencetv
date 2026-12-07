-- Channel art from the December 2026 art pack (files live in the web app's
-- public/art folder). Only fills channels that have no art yet, so anything
-- set in the channel's settings is never overwritten.
UPDATE channels SET artwork_url = 'https://app.influencetvnetwork.com/art/channels/dreamers-and-winners-poster.png'
 WHERE slug = 'drama' AND name ILIKE 'Dreamers%' AND artwork_url IS NULL;
UPDATE channels SET banner_url = 'https://app.influencetvnetwork.com/art/channels/dreamers-and-winners-banner.png'
 WHERE slug = 'drama' AND name ILIKE 'Dreamers%' AND banner_url IS NULL;
UPDATE channels SET artwork_url = 'https://app.influencetvnetwork.com/art/channels/our-tapestry-life-poster.png'
 WHERE slug = 'entertainment' AND name ILIKE 'Tapestry%' AND artwork_url IS NULL;
UPDATE channels SET banner_url = 'https://app.influencetvnetwork.com/art/channels/our-tapestry-life-banner.png'
 WHERE slug = 'entertainment' AND name ILIKE 'Tapestry%' AND banner_url IS NULL;
