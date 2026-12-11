-- Info for helpers at a game or special event (modules/duties/README.md): a free text by those who manage the event's
-- helper duties (meeting point, what to bring). Shown in the helper plan and on the event page to whoever sees the
-- helper plan, without a push; the duty reminder only says that there is info. Deleted with the event.
ALTER TABLE events ADD COLUMN helper_notes TEXT;
