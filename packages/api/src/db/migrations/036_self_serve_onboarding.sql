-- Self-serve onboarding: anyone with a verified account can start a channel
-- and set it up; the network still reviews it before viewers can see it.
ALTER TABLE channels
  -- 'self_serve' (started from the Partners page) or 'admin' (made by the network).
  ADD COLUMN IF NOT EXISTS created_via VARCHAR(20) NOT NULL DEFAULT 'admin',
  -- Reminder emails sent while setup is unfinished, and when the last went out.
  ADD COLUMN IF NOT EXISTS setup_reminders_sent INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS setup_reminded_at TIMESTAMPTZ;
