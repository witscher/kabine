-- Joins through a team's group link (the team's player or parent link) once the team is set up: they wait for a
-- coach of the team (docs/dev/security.md, trust model). One row per joined person, and per child for the parent link.
-- Approving removes the rows (and links the parent to the child); declining removes them together with an access
-- that came into being through the join. Old rows are declined by the hourly job (worker/domain/join-requests.ts).
CREATE TABLE join_requests (
  id          INTEGER PRIMARY KEY,
  team_id     INTEGER NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
  -- Who joined: the player, or the parent
  person_id   INTEGER NOT NULL REFERENCES persons (id) ON DELETE CASCADE,
  -- Parent link: the child the parent asked to be linked to; NULL for the player link
  child_id    INTEGER REFERENCES persons (id) ON DELETE CASCADE,
  -- 1: the access came into being with this join; until a coach approves, it sees nothing of any team
  new_access  INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL
);
CREATE UNIQUE INDEX join_requests_one ON join_requests (team_id, person_id, coalesce(child_id, 0));
CREATE INDEX join_requests_person ON join_requests (person_id, new_access);
