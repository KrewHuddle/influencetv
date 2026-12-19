import Image from "next/image";
import Link from "next/link";
import { eventWhen, KIND_LABEL, type EventCard } from "@/lib/events";

/** An event tile for lists and home rows. */
export function EventCardTile({ e }: { e: EventCard }) {
  const names = e.sellers.map((s) => s.name).join(", ");
  return (
    <Link href={`/events/${e.slug}`} className="group block overflow-hidden rounded-xl border border-itv-border bg-itv-surface">
      <div className="relative aspect-video bg-itv-surface2">
        {e.coverUrl && (
          <Image src={e.coverUrl} alt="" fill unoptimized sizes="(max-width: 768px) 90vw, 360px" className="object-cover transition-transform group-hover:scale-[1.02]" />
        )}
        <span
          className={`absolute left-2 top-2 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white ${
            e.phase === "live" ? "bg-itv-live" : "bg-black/60"
          }`}
        >
          {e.phase === "live" ? "Live now" : e.phase === "ended" ? "Replay" : KIND_LABEL[e.kind]}
        </span>
      </div>
      <div className="p-3">
        <p className="text-xs font-medium text-itv-accent">{eventWhen(e.startsAt)}</p>
        <p className="mt-0.5 line-clamp-2 font-display text-base leading-snug">{e.title}</p>
        {names && <p className="mt-0.5 line-clamp-1 text-xs text-itv-muted">with {names}</p>}
        {e.rsvpCount > 0 && e.phase !== "ended" && <p className="mt-1 text-[11px] text-itv-faint">{e.rsvpCount} going</p>}
      </div>
    </Link>
  );
}
