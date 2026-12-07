"use client";
import Link from "next/link";
import { formatCount, formatDuration } from "@/lib/constants";

export interface VideoSummary {
  id: string;
  title: string;
  thumbnail_url?: string | null;
  creator_name?: string | null;
  creator_username?: string | null;
  duration_seconds?: number | null;
  view_count?: number | null;
}

/** Drop trailing hashtags ("… #shorts") from a title for display. */
const cleanTitle = (t: string) => t.replace(/(\s+#[\w-]+)+\s*$/u, "").trim() || t;

/** One on-demand title: artwork, two-line title, who made it. House style. */
export function VideoCard({ video }: { video: VideoSummary }) {
  return (
    <div className="w-full">
      <Link href={`/watch/${video.id}`} className="group block" aria-label={video.title}>
        <div className="relative aspect-video overflow-hidden bg-itv-surface2 outline outline-1 outline-transparent transition-[outline-color] group-hover:outline-itv-muted group-focus-visible:outline-itv-text">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={video.thumbnail_url || "/placeholder.svg"}
            alt=""
            loading="lazy"
            onError={(e) => {
              // One retry with the placeholder; never a broken-image icon.
              const img = e.currentTarget;
              if (!img.src.endsWith("/placeholder.svg")) img.src = "/placeholder.svg";
            }}
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
          />
          {video.duration_seconds ? (
            <span className="absolute bottom-2 right-2 bg-black/80 px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-itv-text">
              {formatDuration(video.duration_seconds)}
            </span>
          ) : null}
        </div>
        <h3 className="mt-2.5 line-clamp-2 text-[14px] font-semibold leading-snug text-itv-text">{cleanTitle(video.title)}</h3>
      </Link>
      <p className="mt-1 text-[12px] text-itv-muted">
        <CreatorLink name={video.creator_name} username={video.creator_username} />
        {video.view_count ? <> · {formatCount(video.view_count)} views</> : null}
      </p>
    </div>
  );
}

/** Bridges to the unified Creator Hub when a username is present. */
export function CreatorLink({
  name,
  username,
}: {
  name?: string | null;
  username?: string | null;
}) {
  const label = name ?? "Influence TV";
  if (!username) return <span>{label}</span>;
  return (
    <Link href={`/creator/${username}`} className="transition-colors hover:text-itv-accent">
      {label}
    </Link>
  );
}
