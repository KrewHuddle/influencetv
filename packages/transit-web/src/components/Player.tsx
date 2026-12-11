"use client";
import { useEffect, useRef } from "react";

/** HLS episode player: native HLS on Safari, hls.js elsewhere. */
export function Player({ src, poster, onEnded, onStart }: { src: string; poster?: string | null; onEnded?: () => void; onStart?: () => void }) {
  const ref = useRef<HTMLVideoElement>(null);
  const started = useRef(false);

  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    started.current = false;
    let hls: { destroy: () => void } | null = null;
    if (video.canPlayType("application/vnd.apple.mpegurl")) {
      video.src = src;
    } else {
      void import("hls.js").then(({ default: Hls }) => {
        if (!Hls.isSupported()) return;
        const h = new Hls({ maxBufferLength: 20 });
        h.loadSource(src);
        h.attachMedia(video);
        hls = h;
      });
    }
    void video.play().catch(() => undefined);
    return () => {
      hls?.destroy();
      video.removeAttribute("src");
      video.load();
    };
  }, [src]);

  return (
    <video
      ref={ref}
      poster={poster ?? undefined}
      controls
      playsInline
      autoPlay
      onPlay={() => {
        if (!started.current) {
          started.current = true;
          onStart?.();
        }
      }}
      onEnded={onEnded}
      className="h-full w-full bg-black object-contain"
    />
  );
}
