-- Channel posters from the December 2026 art pack (files live in the web app's
-- public/art folder). Only fills channels that have no poster yet, so anything
-- set in the channel's settings is never overwritten.
-- The pack's banners are not applied: they have the title drawn into them,
-- which collides with the title the site prints over a banner.
UPDATE channels SET artwork_url = 'https://app.influencetvnetwork.com/art/channels/dreamers-and-winners-poster.png'
 WHERE slug = 'drama' AND name ILIKE 'Dreamers%' AND artwork_url IS NULL;
UPDATE channels SET artwork_url = 'https://app.influencetvnetwork.com/art/channels/our-tapestry-life-poster.png'
 WHERE slug = 'entertainment' AND name ILIKE 'Tapestry%' AND artwork_url IS NULL;
