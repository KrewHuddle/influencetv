-- Channel covers: the show artwork from the Influence TV Nation site (files
-- live in the web app's public/art/shows folder). Only fills channels that
-- have no art yet, so anything set in the channel's settings is never
-- overwritten. The wide versions are not applied as banners: they have the
-- title drawn in, which collides with the title the site prints over a banner.
UPDATE channels SET artwork_url = 'https://app.influencetvnetwork.com/art/shows/dreamers-and-winners.jpg'
 WHERE slug = 'drama' AND name ILIKE 'Dreamers%' AND artwork_url IS NULL;
UPDATE channels SET artwork_url = 'https://app.influencetvnetwork.com/art/shows/our-tapestry-life.jpg'
 WHERE slug = 'entertainment' AND name ILIKE 'Tapestry%' AND artwork_url IS NULL;
