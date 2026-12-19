-- Haggle TV channel art (files in the website's public/art/channels folder).
UPDATE channels
   SET banner_url  = COALESCE(banner_url, 'https://influencetvnetwork.com/art/channels/haggle-tv-banner.jpg'),
       artwork_url = COALESCE(artwork_url, 'https://influencetvnetwork.com/art/channels/haggle-tv-banner.jpg')
 WHERE slug = 'haggle-tv';
