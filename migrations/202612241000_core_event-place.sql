-- A special event or a game created by hand may take place somewhere the club does not keep as a venue ("Barbecue area at
-- the lake"). The place is then text on the event itself, so it never shows in the lists of venues and goes with the
-- event. At most one of location_id and place is set. The previous release ignores the column and shows no venue.
ALTER TABLE events ADD COLUMN place TEXT;

-- The home game day names the hall from a cache (gameday_cache_ev_upd follows location_id only).
CREATE TRIGGER gameday_cache_place_upd AFTER UPDATE OF place ON events WHEN NEW.kind = 'game'
  BEGIN UPDATE cache_versions SET version = version + 1 WHERE name = 'duties'; END;
