import { query } from "../config/database";
import { redisClient } from "../config/redis";
import { sendEmail } from "../config/email";
import { env } from "../config/env";
import { logger } from "../config/logger";
import { pushToUsers } from "./push";
import { dueReminder, type ReminderKind } from "./haggleEventsLogic";

const esc = (v: string) => v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export const eventPath = (slug: string) => `/events/${slug}`;
export const eventUrl = (slug: string) => `${env.FRONTEND_URL}${eventPath(slug)}`;

const COPY: Record<ReminderKind, { subject: (t: string) => string; push: string; line: string }> = {
  day: { subject: (t) => `Tomorrow on Haggle TV: ${t}`, push: "Starts in 24 hours", line: "starts tomorrow" },
  hour: { subject: (t) => `In 1 hour: ${t}`, push: "Starts in 1 hour", line: "starts in an hour" },
  start: { subject: (t) => `Live now: ${t}`, push: "Live now. Tap to watch", line: "is live now" },
};

/**
 * Send the reminders that are due to everyone who RSVP'd: the day before, an
 * hour before and at the start (phone push + email). Run every minute; a lock
 * keeps two servers from sending twice, and each RSVP row records what it got.
 */
export async function runEventReminders(now = new Date()): Promise<number> {
  const got = await redisClient.set("haggle-events:reminders", "1", "EX", 55, "NX").catch(() => "OK");
  if (got !== "OK") return 0;
  const { rows } = await query<{
    event_id: string; user_id: string; email: string | null; title: string; slug: string; starts_at: Date; rsvp_at: Date;
    day: boolean; hour: boolean; start: boolean;
  }>(
    `SELECT r.event_id, r.user_id, u.email, e.title, e.slug, e.starts_at, r.created_at AS rsvp_at,
            r.reminded_day_at IS NOT NULL AS day, r.reminded_hour_at IS NOT NULL AS hour, r.reminded_start_at IS NOT NULL AS start
       FROM haggle_event_rsvps r
       JOIN haggle_events e ON e.id = r.event_id
       JOIN users u ON u.id = r.user_id
      WHERE e.status = 'approved'
        AND e.starts_at BETWEEN NOW() - interval '30 minutes' AND NOW() + interval '24 hours'
        AND r.reminded_start_at IS NULL
      LIMIT 2000`
  );
  // Group by event and reminder, so one push call goes out per group.
  const groups = new Map<string, { kind: ReminderKind; title: string; slug: string; rows: typeof rows }>();
  for (const r of rows) {
    const kind = dueReminder(new Date(r.starts_at), { day: r.day, hour: r.hour, start: r.start }, new Date(r.rsvp_at), now);
    if (!kind) continue;
    const k = `${r.event_id}:${kind}`;
    if (!groups.has(k)) groups.set(k, { kind, title: r.title, slug: r.slug, rows: [] });
    groups.get(k)!.rows.push(r);
  }
  let sent = 0;
  for (const g of groups.values()) {
    const col = g.kind === "day" ? "reminded_day_at" : g.kind === "hour" ? "reminded_hour_at" : "reminded_start_at";
    // Mark first, so a crash part-way never sends the same reminder twice.
    const marked = await query<{ user_id: string }>(
      `UPDATE haggle_event_rsvps SET ${col} = NOW()
        WHERE event_id = $1 AND user_id = ANY($2::uuid[]) AND ${col} IS NULL RETURNING user_id`,
      [g.rows[0].event_id, g.rows.map((r) => r.user_id)]
    );
    const ids = new Set(marked.rows.map((r) => r.user_id));
    const who = g.rows.filter((r) => ids.has(r.user_id));
    if (!who.length) continue;
    const c = COPY[g.kind];
    const path = eventPath(g.slug);
    await pushToUsers(who.map((r) => r.user_id), { title: g.title, body: c.push, data: { path } });
    const url = eventUrl(g.slug);
    for (const r of who) {
      if (!r.email) continue;
      await sendEmail(
        r.email,
        c.subject(g.title),
        `<p><strong>${esc(g.title)}</strong> ${c.line} on Haggle TV.</p><p><a href="${url}">${g.kind === "start" ? "Watch now" : "See the event"}</a></p>` +
          `<p style="color:#888;font-size:12px">You RSVP'd to this event. You can cancel your RSVP on the event page.</p>`,
        `${g.title} ${c.line} on Haggle TV: ${url}`
      ).catch(() => undefined);
      sent++;
    }
  }
  if (sent) logger.info({ sent }, "event reminders sent");
  return sent;
}

/** A seller asked for an event: tell the network's admins. */
export async function notifyAdminsEventRequested(eventId: string, title: string, sellerName: string): Promise<void> {
  const { rows } = await query<{ email: string }>("SELECT email FROM users WHERE role = 'super_admin' AND email IS NOT NULL");
  const url = `${env.FRONTEND_URL}/studio/events?review=${eventId}`;
  for (const r of rows) {
    await sendEmail(
      r.email,
      `Event request: ${title}`,
      `<p>${esc(sellerName)} asked for a Haggle TV event: <strong>${esc(title)}</strong>.</p><p><a href="${url}">Review it</a></p>`,
      `${sellerName} asked for a Haggle TV event: ${title}. Review: ${url}`
    ).catch(() => undefined);
  }
}

/** Tell the seller who asked whether their event was approved or declined. */
export async function notifyEventDecision(eventId: string): Promise<void> {
  const { rows } = await query<{ email: string | null; title: string; slug: string; status: string; decline_reason: string | null }>(
    `SELECT u.email, e.title, e.slug, e.status, e.decline_reason
       FROM haggle_events e JOIN users u ON u.id = e.created_by WHERE e.id = $1`,
    [eventId]
  );
  const e = rows[0];
  if (!e?.email) return;
  if (e.status === "approved") {
    const url = eventUrl(e.slug);
    await sendEmail(
      e.email,
      `Approved: ${e.title}`,
      `<p>Your Haggle TV event <strong>${esc(e.title)}</strong> is approved and on the events page.</p><p><a href="${url}">See it and share it</a></p>`,
      `Your Haggle TV event ${e.title} is approved: ${url}`
    ).catch(() => undefined);
  } else if (e.status === "declined") {
    const why = e.decline_reason ? ` Reason: ${e.decline_reason}` : "";
    await sendEmail(
      e.email,
      `Not approved: ${e.title}`,
      `<p>Your Haggle TV event <strong>${esc(e.title)}</strong> wasn't approved.${esc(why)}</p><p>You can change it and ask again in Studio → Events.</p>`,
      `Your Haggle TV event ${e.title} wasn't approved.${why}`
    ).catch(() => undefined);
  }
}
