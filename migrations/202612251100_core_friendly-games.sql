-- A game created by hand can be marked as a friendly. The previous release ignores the column and shows it as any game.
ALTER TABLE events ADD COLUMN friendly INTEGER NOT NULL DEFAULT 0;
