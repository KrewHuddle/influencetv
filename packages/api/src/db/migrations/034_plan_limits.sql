-- Plan limits. A network channel is run by Influence TV itself: it has every
-- feature and no plan or bill. Every channel already on the network when plan
-- limits arrived is the network's own (none has an outside owner), so they
-- start as network channels; channels onboarded later start on Partner.
ALTER TABLE channels ADD COLUMN IF NOT EXISTS is_network BOOLEAN NOT NULL DEFAULT false;

UPDATE channels c SET is_network = true
 WHERE NOT EXISTS (SELECT 1 FROM channel_members m WHERE m.channel_id = c.id)
   AND NOT EXISTS (SELECT 1 FROM channel_invites i WHERE i.channel_id = c.id)
   AND NOT EXISTS (SELECT 1 FROM network_settings s WHERE s.key = 'plan_limits_seeded');

INSERT INTO network_settings (key, value) VALUES ('plan_limits_seeded', 'true')
ON CONFLICT (key) DO NOTHING;
