-- Transit TV rewards: rewarded ads pay coins, and the daily check-in grows over a 7-day streak.
ALTER TABLE coin_ledger DROP CONSTRAINT IF EXISTS coin_ledger_reason_check;
ALTER TABLE coin_ledger ADD CONSTRAINT coin_ledger_reason_check
  CHECK (reason IN ('purchase', 'unlock', 'daily_bonus', 'grant', 'refund', 'ad_reward'));
-- Which day of the 7-day check-in the viewer reached on last_bonus_on (1-7).
ALTER TABLE coin_wallets ADD COLUMN IF NOT EXISTS bonus_streak SMALLINT NOT NULL DEFAULT 0;
