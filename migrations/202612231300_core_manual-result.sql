-- Coaches enter the result of a game themselves. 1 = entered by hand: a result from the game schedule replaces it, a
-- schedule without one leaves it. Results stored so far all come from a game schedule.
ALTER TABLE events ADD COLUMN result_manual INTEGER NOT NULL DEFAULT 0;
