-- Special events that ask for a response (RSVP, also per family) can say until when: the last day to answer, local date
-- YYYY-MM-DD. The reminders then count from this day instead of the event. The previous release ignores the column.
ALTER TABLE events ADD COLUMN respond_by TEXT;
