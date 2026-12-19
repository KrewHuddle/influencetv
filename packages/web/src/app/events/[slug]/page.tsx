"use client";
import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import useSWR from "swr";
import { CalendarPlus, Share2 } from "lucide-react";
import { api, swrFetcher } from "@/lib/api";
import { API_URL } from "@/lib/constants";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/components/ui/Toast";
import { Button } from "@/components/ui/Button";
import { PriceTag } from "@/components/ui/PriceTag";
import { Countdown } from "@/components/events/Countdown";
import { eventWhen, itemTime, KIND_LABEL, watchPath, type EventDetail, type EventProduct } from "@/lib/events";

interface Resp {
  event: EventDetail;
  products: EventProduct[];
  rsvped: boolean;
  canManage: boolean;
}

export default function EventPage({ params }: { params: { slug: string } }) {
  const { user } = useAuth();
  const router = useRouter();
  const { toast } = useToast();
  // Signed-in state changes whether we've RSVP'd, so the key includes it.
  const { data, error, mutate } = useSWR<Resp>([`/api/events/${params.slug}`, user?.id ?? ""], ([u]: [string]) => swrFetcher<Resp>(u), {
    shouldRetryOnError: false,
  });
  const [busy, setBusy] = useState(false);

  if (error) return <div className="p-8 text-sm text-itv-muted">This event isn&apos;t available.</div>;
  if (!data) return <div className="p-8 text-sm text-itv-muted">Loading…</div>;
  const { event: e, products, rsvped, canManage } = data;
  const host = e.sellers.find((s) => s.role === "host");

  const rsvp = async () => {
    if (!user) {
      router.push(`/login?next=${encodeURIComponent(`/events/${e.slug}`)}`);
      return;
    }
    setBusy(true);
    try {
      const r = rsvped ? await api.delete(`/api/events/${e.slug}/rsvp`) : await api.post(`/api/events/${e.slug}/rsvp`);
      const d = r.data.data as { rsvped: boolean; rsvpCount: number };
      await mutate({ ...data, rsvped: d.rsvped, event: { ...e, rsvpCount: d.rsvpCount } }, { revalidate: false });
      if (d.rsvped) toast({ title: "You're going", description: "We'll remind you the day before, an hour before and when it starts." });
    } catch {
      toast({ title: "Couldn't save your RSVP", description: "Try again.", variant: "error" });
    } finally {
      setBusy(false);
    }
  };

  const share = async () => {
    const payload = { title: e.title, text: e.shareText, url: e.url };
    try {
      if (navigator.share) await navigator.share(payload);
      else {
        await navigator.clipboard.writeText(e.url);
        toast({ title: "Link copied" });
      }
    } catch {
      /* closed the share sheet */
    }
  };

  return (
    <div className="mx-auto max-w-5xl px-6 py-8">
      {canManage && e.status && e.status !== "approved" && (
        <div className="mb-4 rounded-lg border border-itv-border bg-itv-surface2 px-4 py-2 text-sm">
          {e.status === "requested" && "Waiting for the network to approve this event. Only you can see this page."}
          {e.status === "declined" && `Not approved${e.declineReason ? `: ${e.declineReason}` : ""}. Change it in Studio → Events and it goes back for review.`}
          {e.status === "cancelled" && "This event was cancelled."}
        </div>
      )}

      <div className="relative aspect-[21/9] overflow-hidden rounded-2xl bg-itv-surface2">
        {e.coverUrl && <Image src={e.coverUrl} alt="" fill priority unoptimized sizes="(max-width: 1024px) 100vw, 1024px" className="object-cover" />}
        {e.phase === "live" && (
          <span className="absolute left-4 top-4 rounded-full bg-itv-live px-3 py-1 text-xs font-semibold uppercase text-white">Live now</span>
        )}
      </div>

      <div className="mt-6 grid gap-8 md:grid-cols-[1fr_300px]">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[2px] text-itv-accent">{KIND_LABEL[e.kind]}</p>
          <h1 className="mt-1 font-display text-3xl leading-tight">{e.title}</h1>
          {e.tagline && <p className="mt-2 text-lg text-itv-muted">{e.tagline}</p>}
          <p className="mt-3 text-sm font-medium">{eventWhen(e.startsAt)}</p>
          <p className="text-xs text-itv-muted">Live on {e.channelName ?? "Haggle TV"} · website, phone app, Fire TV and Roku</p>

          {e.description && <p className="mt-6 whitespace-pre-line text-sm leading-relaxed text-itv-muted">{e.description}</p>}

          {e.sellers.length > 0 && (
            <section className="mt-8">
              <h2 className="mb-3 font-display text-lg">Featuring</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                {e.sellers.map((s) => (
                  <Link key={s.id} href={`/shop/${s.id}`} className="flex items-center gap-3 rounded-xl border border-itv-border bg-itv-surface p-3 hover:border-itv-muted">
                    <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded-full bg-itv-surface2">
                      {s.avatarUrl && <Image src={s.avatarUrl} alt="" fill unoptimized sizes="48px" className="object-cover" />}
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold">
                        {s.name}
                        {s.role === "host" && <span className="ml-2 text-[10px] uppercase tracking-wide text-itv-accent">Host</span>}
                      </p>
                      {s.blurb && <p className="line-clamp-2 text-xs text-itv-muted">{s.blurb}</p>}
                    </div>
                  </Link>
                ))}
              </div>
            </section>
          )}

          {products.length > 0 && (
            <section className="mt-8">
              <h2 className="mb-1 font-display text-lg">{e.phase === "upcoming" ? "Sneak peek" : "On sale tonight"}</h2>
              <p className="mb-3 text-xs text-itv-muted">
                {e.phase === "upcoming" ? "A look at what's coming. Launch-night deals and auctions happen live." : "Shop now or watch live for deals and auctions."}
              </p>
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                {products.map((p) => (
                  <Link
                    key={p.id}
                    href={p.bookId ? `/books/${p.bookId}` : `/shop/product/${p.id}`}
                    className="group block overflow-hidden rounded-xl border border-itv-border bg-itv-surface"
                  >
                    <div className="relative aspect-square bg-itv-surface2">
                      {p.thumbnailUrl && <Image src={p.thumbnailUrl} alt="" fill unoptimized sizes="200px" className="object-contain" />}
                    </div>
                    <div className="p-2.5">
                      {p.note && <p className="text-[10px] font-semibold uppercase tracking-wide text-itv-accent">{p.note}</p>}
                      <p className="line-clamp-2 text-sm">{p.title}</p>
                      {p.priceCents > 0 && <PriceTag cents={p.priceCents} compareAtCents={p.compareAtPriceCents} size="sm" />}
                    </div>
                  </Link>
                ))}
              </div>
            </section>
          )}

          {e.runOfShow.length > 0 && (
            <section className="mt-8">
              <h2 className="mb-3 font-display text-lg">Run of show</h2>
              <ol className="space-y-2">
                {e.runOfShow.map((r, i) => (
                  <li key={i} className="flex gap-4 rounded-lg bg-itv-surface px-3 py-2">
                    <span className="w-20 shrink-0 text-sm tabular-nums text-itv-accent">{itemTime(e.startsAt, r.minute)}</span>
                    <span>
                      <span className="text-sm font-medium">{r.title}</span>
                      {r.note && <span className="block text-xs text-itv-muted">{r.note}</span>}
                    </span>
                  </li>
                ))}
              </ol>
            </section>
          )}
        </div>

        <aside className="space-y-4 md:sticky md:top-20 md:self-start">
          <div className="rounded-xl border border-itv-border bg-itv-surface p-4">
            {e.phase === "upcoming" && <Countdown to={e.startsAt} className="mb-4" />}
            {e.phase === "live" ? (
              <Link href={watchPath(e)}>
                <Button className="w-full" variant="live">Watch live</Button>
              </Link>
            ) : e.phase === "upcoming" ? (
              <Button className="w-full" variant={rsvped ? "subtle" : "primary"} disabled={busy} onClick={rsvp}>
                {rsvped ? "You're going · Cancel RSVP" : "RSVP free"}
              </Button>
            ) : (
              <p className="text-sm text-itv-muted">This event has ended.{host ? ` Shop ${host.name}'s store any time.` : ""}</p>
            )}
            {e.phase !== "ended" && (
              <p className="mt-2 text-center text-xs text-itv-faint">
                {e.rsvpCount > 0 ? `${e.rsvpCount} going · ` : ""}Reminders the day before, an hour before and at the start
              </p>
            )}
          </div>

          {e.phase !== "ended" && (
            <div className="flex gap-2">
              <a href={e.calendar.google} target="_blank" rel="noopener" className="flex-1">
                <Button variant="ghost" size="sm" className="w-full">
                  <CalendarPlus size={14} className="mr-1.5" /> Google Calendar
                </Button>
              </a>
              <a href={`${API_URL}${e.calendar.ics}`} className="flex-1">
                <Button variant="ghost" size="sm" className="w-full">
                  <CalendarPlus size={14} className="mr-1.5" /> Apple / Outlook
                </Button>
              </a>
            </div>
          )}
          <Button variant="subtle" size="sm" className="w-full" onClick={share}>
            <Share2 size={14} className="mr-1.5" /> Share this event
          </Button>
          {canManage && (
            <Link href={`/studio/events?edit=${e.id}`} className="block text-center text-xs text-itv-accent hover:underline">
              Edit in Studio
            </Link>
          )}
        </aside>
      </div>
    </div>
  );
}
