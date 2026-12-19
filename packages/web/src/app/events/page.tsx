"use client";
import useSWR from "swr";
import { swrFetcher } from "@/lib/api";
import { EventCardTile } from "@/components/events/EventCardTile";
import type { EventCard } from "@/lib/events";

export default function EventsPage() {
  const { data, error } = useSWR<{ events: EventCard[] }>("/api/events", swrFetcher, { shouldRetryOnError: false });
  const { data: past } = useSWR<{ events: EventCard[] }>("/api/events?scope=past", swrFetcher, { shouldRetryOnError: false });
  const events = data?.events ?? [];

  return (
    <div className="mx-auto max-w-6xl px-6 py-8">
      <p className="text-xs font-semibold uppercase tracking-[2px] text-itv-accent">Haggle TV</p>
      <h1 className="font-display text-3xl">Events</h1>
      <p className="mt-1 text-sm text-itv-muted">
        Launch nights, new seller showcases and special live selling nights. RSVP free and we&apos;ll remind you.
      </p>

      {error && <p className="mt-8 text-sm text-itv-muted">Couldn&apos;t load events right now.</p>}
      {!error && !data && <p className="mt-8 text-sm text-itv-muted">Loading…</p>}
      {data && events.length === 0 && <p className="mt-8 text-sm text-itv-muted">No events on the calendar yet. Check back soon.</p>}
      {events.length > 0 && (
        <div className="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {events.map((e) => <EventCardTile key={e.id} e={e} />)}
        </div>
      )}

      {(past?.events.length ?? 0) > 0 && (
        <section className="mt-12">
          <h2 className="mb-3 font-display text-lg">Past events</h2>
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {past!.events.map((e) => <EventCardTile key={e.id} e={e} />)}
          </div>
        </section>
      )}
    </div>
  );
}
