-- Portrait (vertical) videos: Shorts and phone-shot episodes.
--
-- YouTube's thumbnail for a vertical video is the frame centred on a blurred
-- 16:9 plate, which looks wrong in a widescreen tile. Knowing the shape lets
-- the site give those titles tall tiles (cropped to the frame) and keep them
-- out of widescreen slots. NULL = not known yet.
ALTER TABLE videos ADD COLUMN IF NOT EXISTS is_vertical BOOLEAN;
CREATE INDEX IF NOT EXISTS idx_videos_vertical ON videos (is_vertical) WHERE is_vertical IS TRUE;
