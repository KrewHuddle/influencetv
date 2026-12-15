-- Which phone app a push token belongs to: the Influence TV app or Transit TV.
-- Each app hears about its own things (Transit TV: new episodes of Transit shows).
ALTER TABLE push_tokens ADD COLUMN IF NOT EXISTS app VARCHAR(16) NOT NULL DEFAULT 'influence';
ALTER TABLE push_tokens DROP CONSTRAINT IF EXISTS push_tokens_app_check;
ALTER TABLE push_tokens ADD CONSTRAINT push_tokens_app_check CHECK (app IN ('influence', 'transit'));
CREATE INDEX IF NOT EXISTS idx_push_tokens_app ON push_tokens (app);
