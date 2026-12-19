-- Haggle TV events: launch nights and other special live selling nights,
-- set up like an Eventbrite event. Free RSVP (no tickets); people who RSVP
-- get reminders the day before, an hour before and when it starts.
CREATE TABLE IF NOT EXISTS haggle_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug VARCHAR(120) NOT NULL UNIQUE,
  title VARCHAR(200) NOT NULL,
  tagline VARCHAR(300),
  description TEXT,
  cover_url VARCHAR(1000),
  -- launch (author or product launch), showcase (new sellers), special (anything else)
  kind VARCHAR(20) NOT NULL DEFAULT 'launch' CHECK (kind IN ('launch', 'showcase', 'special')),
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  -- Where it airs: the shared Haggle TV channel unless set.
  channel_id UUID REFERENCES channels(id) ON DELETE SET NULL,
  -- requested (a seller asked, waiting on the network) → approved, or declined; cancelled any time.
  status VARCHAR(20) NOT NULL DEFAULT 'requested'
    CHECK (status IN ('requested', 'approved', 'declined', 'cancelled')),
  decline_reason TEXT,
  -- [{ "minute": 0, "title": "Interview", "note": "..." }, ...] minutes after the start.
  run_of_show JSONB NOT NULL DEFAULT '[]'::jsonb,
  featured BOOLEAN NOT NULL DEFAULT FALSE,
  -- The host's scheduled show on the channel, made when the event is approved
  -- (holds the Haggle TV stage for them, lines up auctions, alerts followers).
  live_shop_id UUID REFERENCES live_shops(id) ON DELETE SET NULL,
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (ends_at > starts_at)
);
CREATE INDEX IF NOT EXISTS idx_haggle_events_starts ON haggle_events (starts_at);
CREATE INDEX IF NOT EXISTS idx_haggle_events_status ON haggle_events (status);

-- Who is featured: the host and any guest sellers (authors, makers, brands).
CREATE TABLE IF NOT EXISTS haggle_event_sellers (
  event_id UUID NOT NULL REFERENCES haggle_events(id) ON DELETE CASCADE,
  seller_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role VARCHAR(20) NOT NULL DEFAULT 'guest' CHECK (role IN ('host', 'guest')),
  blurb VARCHAR(500),
  sort INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (event_id, seller_id)
);
CREATE INDEX IF NOT EXISTS idx_haggle_event_sellers_seller ON haggle_event_sellers (seller_id);

-- What's for sale: sneak peeks before, the pinned items on the night.
CREATE TABLE IF NOT EXISTS haggle_event_products (
  event_id UUID NOT NULL REFERENCES haggle_events(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  -- e.g. "Launch-night price", "Signed-copy auction"
  note VARCHAR(200),
  sort INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (event_id, product_id)
);

CREATE TABLE IF NOT EXISTS haggle_event_rsvps (
  event_id UUID NOT NULL REFERENCES haggle_events(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reminded_day_at TIMESTAMPTZ,
  reminded_hour_at TIMESTAMPTZ,
  reminded_start_at TIMESTAMPTZ,
  PRIMARY KEY (event_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_haggle_event_rsvps_user ON haggle_event_rsvps (user_id);
