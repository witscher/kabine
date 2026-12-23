-- Tournament module: with "every team gets a coach" some of those who are there coach a team instead of playing.
-- A new column with a default only.
ALTER TABLE tournament_entries ADD COLUMN coach INTEGER NOT NULL DEFAULT 0 CHECK (coach IN (0, 1));
