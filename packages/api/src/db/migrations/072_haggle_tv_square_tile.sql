-- Find your channel tiles are square: Haggle TV uses its square H TV art.
UPDATE channels SET artwork_url = 'https://influencetvnetwork.com/art/channels/haggle-tv-square.jpg'
 WHERE slug = 'haggle-tv' AND (artwork_url IS NULL OR artwork_url LIKE '%/art/channels/haggle-tv-banner.jpg');
