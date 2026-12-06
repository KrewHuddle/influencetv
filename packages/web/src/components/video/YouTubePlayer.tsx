"use client";

interface Props {
  youtubeVideoId: string;
  title?: string;
  /** Seconds into the video to start at (live channels join mid-programme). */
  startOffset?: number;
  autoPlay?: boolean;
  /** Live-channel mode: no scrubbing or keyboard seeking, so every viewer
   *  stays on the channel's clock. */
  linear?: boolean;
}

/**
 * A YouTube title, played by YouTube's own embedded player.
 *
 * The video is never fetched or re-hosted by us — the player loads it straight
 * from YouTube (privacy-enhanced domain), and YouTube may show its own ads.
 */
export function YouTubePlayer({
  youtubeVideoId,
  title,
  startOffset = 0,
  autoPlay = false,
  linear = false,
}: Props) {
  const params = new URLSearchParams({
    rel: "0",
    modestbranding: "1",
    playsinline: "1",
    ...(autoPlay ? { autoplay: "1" } : {}),
    // Browsers only allow autoplay with sound off; the viewer unmutes.
    ...(autoPlay && linear ? { mute: "1" } : {}),
    ...(startOffset > 0 ? { start: String(Math.floor(startOffset)) } : {}),
    ...(linear ? { controls: "0", disablekb: "1", fs: "1" } : {}),
  });

  return (
    <div className="relative aspect-video w-full overflow-hidden bg-black">
      <iframe
        // Remount when the programme or join point changes.
        key={`${youtubeVideoId}:${Math.floor(startOffset)}`}
        src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(youtubeVideoId)}?${params.toString()}`}
        title={title ?? "YouTube video"}
        className="absolute inset-0 h-full w-full"
        allow="accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture; fullscreen"
        allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin"
      />
    </div>
  );
}
