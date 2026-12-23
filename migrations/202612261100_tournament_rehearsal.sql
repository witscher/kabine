-- Tournament module: a rehearsal before the event. 1: check-ins, teams and games so far are only a try of the organisers;
-- nobody else sees them, and they go when it ends or the tournament really starts. A new column with a default only.
ALTER TABLE tournaments ADD COLUMN rehearsal INTEGER NOT NULL DEFAULT 0 CHECK (rehearsal IN (0, 1));
