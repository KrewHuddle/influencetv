import { query } from "../config/database";
import { env } from "../config/env";
import { logger } from "../config/logger";
import { sendEmail, setupReminderEmail } from "../config/email";
import { channelTeamEmails } from "./channelStatus";
import { setupState, type SetupStep } from "./channelOnboarding";

// Nudges for channels whose setup is unfinished: one day after the channel
// is started, then three days and a week after the previous reminder; then
// they stop. A channel that has been sent
// in for review (or approved) gets none.

const SCHEDULE_DAYS = [1, 3, 7];

export const STEP_LABEL: Record<SetupStep["key"], string> = {
  profile: "add a description and channel art",
  content: "add your first video",
  plan: "choose a plan",
  payouts: "connect payouts",
  agreement: "accept the partner agreement",
  review: "send it in for review",
};

export const setupUrl = (channelId: string) => `${env.FRONTEND_URL}/studio/channels/${channelId}/setup`;

/** Send the reminders that are due. Returns how many channels were emailed. */
export async function sendSetupReminders(now = new Date()): Promise<number> {
  const { rows } = await query<{ id: string; name: string; setup_reminders_sent: number }>(
    `SELECT id, name, setup_reminders_sent FROM channels
      WHERE review_status = 'draft' AND suspended_at IS NULL
        AND setup_reminders_sent < $1
        -- days since the last reminder (or since the channel was started)
        AND COALESCE(setup_reminded_at, created_at) <
            $2::timestamptz - make_interval(days => (ARRAY[${SCHEDULE_DAYS.join(",")}])[setup_reminders_sent + 1])
      ORDER BY created_at
      LIMIT 200`,
    [SCHEDULE_DAYS.length, now]
  );
  let sent = 0;
  for (const c of rows) {
    // Claim it first, so a second worker can't send the same reminder.
    const claim = await query(
      `UPDATE channels SET setup_reminders_sent = setup_reminders_sent + 1, setup_reminded_at = $3
        WHERE id = $1 AND setup_reminders_sent = $2`,
      [c.id, c.setup_reminders_sent, now]
    );
    if (!claim.rowCount) continue;
    try {
      const state = await setupState(c.id);
      // The steps before sending it in (as the setup wizard counts them).
      const steps = state.steps.filter((s) => s.required && s.key !== "review");
      const next = state.readyToSubmit ? { key: "review" as const } : steps.find((s) => !s.done);
      if (!next) continue;
      const done = steps.filter((s) => s.done).length;
      const m = setupReminderEmail(c.name, STEP_LABEL[next.key], done, steps.length, setupUrl(c.id));
      for (const email of await channelTeamEmails(c.id)) await sendEmail(email, m.subject, m.html, m.text);
      sent++;
    } catch (err) {
      logger.warn({ channelId: c.id, err: (err as Error).message }, "setup reminder failed");
    }
  }
  return sent;
}
