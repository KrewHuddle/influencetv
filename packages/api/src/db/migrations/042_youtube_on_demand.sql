-- YouTube titles that got their original file keep their YouTube video for
-- on-demand viewing; channels air the file. Titles swapped before this
-- change get their YouTube id back (unless another video now uses it).
UPDATE videos v
   SET youtube_video_id = v.replaced_youtube_id
 WHERE v.youtube_video_id IS NULL
   AND v.replaced_youtube_id IS NOT NULL
   AND v.s3_mezzanine_key IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM videos o WHERE o.youtube_video_id = v.replaced_youtube_id);
