-- YouTube videos in a channel's library.
--
-- A YouTube import is an ordinary `videos` row (type 'youtube_embed', status
-- 'ready') so browse, the watch page and the schedule treat it like any other
-- title. It has no HLS rendition: players embed YouTube's own player, and the
-- linear playout stream shows a slate for that slot while clients switch to
-- the embed. The file itself is never downloaded or re-streamed.

ALTER TABLE videos ADD COLUMN IF NOT EXISTS youtube_video_id VARCHAR(20);
ALTER TABLE videos ADD COLUMN IF NOT EXISTS youtube_channel_title VARCHAR(255);

-- The channel a title belongs to. Uploads are still tied to a channel through
-- their uploader's membership; this lets network staff (who are not members)
-- import on a channel's behalf and have it land in that channel's library.
ALTER TABLE videos ADD COLUMN IF NOT EXISTS channel_id UUID REFERENCES channels(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_videos_channel ON videos (channel_id);
-- One copy of a given YouTube video per channel.
CREATE UNIQUE INDEX IF NOT EXISTS uq_videos_channel_youtube
  ON videos (channel_id, youtube_video_id)
  WHERE youtube_video_id IS NOT NULL;
