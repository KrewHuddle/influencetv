-- Access keys for AI tools (the MCP endpoint). A key acts as the person who
-- created it: it can do what they can do, and nothing more. Only a hash is
-- stored; the key itself is shown once, when it is made.
CREATE TABLE IF NOT EXISTS ai_access_keys (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name         VARCHAR(120) NOT NULL,
  key_hash     CHAR(64) NOT NULL UNIQUE,
  key_hint     VARCHAR(12) NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_used_at TIMESTAMPTZ,
  revoked_at   TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_ai_access_keys_user ON ai_access_keys(user_id);

-- What the AI changed, so a bad week can be traced and undone.
CREATE TABLE IF NOT EXISTS ai_actions (
  id         BIGSERIAL PRIMARY KEY,
  user_id    UUID REFERENCES users(id) ON DELETE SET NULL,
  source     VARCHAR(20) NOT NULL,          -- 'mcp' | 'assistant'
  tool       VARCHAR(60) NOT NULL,
  input      JSONB NOT NULL DEFAULT '{}',
  ok         BOOLEAN NOT NULL,
  summary    TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ai_actions_created ON ai_actions(created_at DESC);
