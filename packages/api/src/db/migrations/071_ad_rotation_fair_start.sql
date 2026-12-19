-- Fair rotation for new or re-activated campaigns. Breaks go to the
-- least-served campaign first; a brand-new campaign (0 views) used to win
-- every break until it caught up. Now a campaign joins the rotation level
-- with the least-served active campaign. pacing_start only affects rotation
-- order, never budgets, targets or billing (those still use impressions_served).
ALTER TABLE ad_campaigns ADD COLUMN IF NOT EXISTS pacing_start BIGINT NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION ad_campaigns_fair_start() RETURNS trigger AS $$
BEGIN
  IF NEW.is_active AND (TG_OP = 'INSERT' OR NOT OLD.is_active) THEN
    NEW.pacing_start := GREATEST(0, COALESCE((
      SELECT MIN(c.impressions_served + c.pacing_start) FROM ad_campaigns c
       WHERE c.is_active AND c.id <> NEW.id AND NOT c.is_sponsor_spot
    ), 0) - NEW.impressions_served);
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS ad_campaigns_fair_start ON ad_campaigns;
CREATE TRIGGER ad_campaigns_fair_start
  BEFORE INSERT OR UPDATE OF is_active ON ad_campaigns
  FOR EACH ROW EXECUTE FUNCTION ad_campaigns_fair_start();
