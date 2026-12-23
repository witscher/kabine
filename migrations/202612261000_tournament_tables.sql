-- Tournament module (modules/tournament/README.md): an in-house tournament at a special event. New tables only.

-- One row per event. JSON, because everyone reads a tournament as a whole: `setup` (fields, times, scoring), `plan` (the
-- chosen format, length of the games, names of the teams, order of the lot; NULL until teams are drawn) and `games`
-- (schedule and results; NULL until the teams are confirmed). No personal data. `version` guards against two devices
-- changing it at the same time.
CREATE TABLE tournaments (
  event_id   INTEGER PRIMARY KEY REFERENCES events (id) ON DELETE CASCADE,
  phase      TEXT NOT NULL DEFAULT 'setup' CHECK (phase IN ('setup', 'checkin', 'games', 'ended')),
  setup      TEXT NOT NULL,
  plan       TEXT,
  games      TEXT,
  version    INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
-- Home asks for a running tournament on every load: nearly always empty
CREATE INDEX tournaments_running ON tournaments (event_id) WHERE phase IN ('checkin', 'games');

-- Who is there: a person of the club or a guest with a name. Deleted seven days after the event.
CREATE TABLE tournament_entries (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id    INTEGER NOT NULL REFERENCES tournaments (event_id) ON DELETE CASCADE,
  person_id   INTEGER REFERENCES persons (id) ON DELETE CASCADE,
  guest_first TEXT,
  guest_last  TEXT,
  age_class   TEXT,                                               -- guests: code of the age class, if known
  team        INTEGER,                                            -- number of the tournament team, from 0
  added_by    INTEGER REFERENCES persons (id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK ((person_id IS NULL) <> (guest_first IS NULL))
);
CREATE UNIQUE INDEX tournament_entries_person ON tournament_entries (event_id, person_id) WHERE person_id IS NOT NULL;
CREATE INDEX tournament_entries_event ON tournament_entries (event_id);
CREATE INDEX tournament_entries_of_person ON tournament_entries (person_id) WHERE person_id IS NOT NULL;
CREATE INDEX tournament_entries_added_by ON tournament_entries (added_by) WHERE added_by IS NOT NULL;
