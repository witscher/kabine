-- A player's main team ("Stammmannschaft"): players may play in several teams, one of them is responsible for them
-- (access, parent links, leaving the club; worker/auth/access-links.ts). Marked on the membership, so it goes when the
-- membership goes. Only for role 'player' in teams, not in groups.
ALTER TABLE team_memberships ADD COLUMN is_main INTEGER NOT NULL DEFAULT 0 CHECK (is_main IN (0, 1));

-- Whoever plays in one team only: that one. For players of several teams an admin decides (Administration → People).
UPDATE team_memberships SET is_main = 1
 WHERE role = 'player' AND team_id IN (SELECT id FROM teams WHERE kind = 'team')
   AND (SELECT count(*) FROM team_memberships o JOIN teams t ON t.id = o.team_id AND t.kind = 'team'
         WHERE o.person_id = team_memberships.person_id AND o.role = 'player') = 1;

-- Triggers, so every way a membership comes into being or ends is covered (squad, lists, season change, restore).
-- The first team of a player becomes the main team; further teams leave it as it is.
CREATE TRIGGER main_team_first AFTER INSERT ON team_memberships
WHEN NEW.role = 'player' AND NEW.is_main = 0
 AND EXISTS (SELECT 1 FROM teams WHERE id = NEW.team_id AND kind = 'team')
 AND NOT EXISTS (SELECT 1 FROM team_memberships o JOIN teams t ON t.id = o.team_id AND t.kind = 'team'
                  WHERE o.person_id = NEW.person_id AND o.role = 'player' AND o.team_id <> NEW.team_id)
BEGIN
  UPDATE team_memberships SET is_main = 1 WHERE person_id = NEW.person_id AND team_id = NEW.team_id AND role = 'player';
END;

-- One main team per person: a membership that comes as the main one (season change, restore) replaces the mark
CREATE TRIGGER main_team_given AFTER INSERT ON team_memberships
WHEN NEW.is_main = 1
BEGIN
  UPDATE team_memberships SET is_main = 0 WHERE person_id = NEW.person_id AND is_main = 1 AND team_id <> NEW.team_id;
END;

-- Out of the main team: if one other team remains, it takes over; with several an admin decides
CREATE TRIGGER main_team_left AFTER DELETE ON team_memberships
WHEN OLD.is_main = 1
BEGIN
  UPDATE team_memberships SET is_main = 1
   WHERE person_id = OLD.person_id AND role = 'player' AND team_id IN (SELECT id FROM teams WHERE kind = 'team')
     AND (SELECT count(*) FROM team_memberships o JOIN teams t ON t.id = o.team_id AND t.kind = 'team'
           WHERE o.person_id = OLD.person_id AND o.role = 'player') = 1;
END;
