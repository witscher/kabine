-- Attendance after an event: "late" is somebody who was there, but not on time. It is an addition to "present" and not a
-- status of its own, so everything that counts who was there stays right, also in the previous release, which ignores the
-- columns. New columns with a default only.
ALTER TABLE attendance_marks ADD COLUMN delayed INTEGER NOT NULL DEFAULT 0 CHECK (delayed IN (0, 1));
-- The record. Not to be confused with is_late: declined after the deadline.
ALTER TABLE attendance ADD COLUMN delayed INTEGER NOT NULL DEFAULT 0 CHECK (delayed IN (0, 1));
-- Totals per season: of the events in `value`, how many late (training_present and game_present only)
ALTER TABLE season_stats ADD COLUMN delayed INTEGER NOT NULL DEFAULT 0;
