-- Helper duties: "who helps" on the line of the duty plan and on the time block instead of on the duty type
-- (docs/dev/decisions.md, "Who helps in the duty plan"):
-- * who: the people who help, as a list of words ('parents,players'); with certain teams the people of those teams.
-- * assign_only: 1 the coach assigns, 0 people sign up themselves.
-- NULL means as before: "who helps" and "assigned by the coach" of the duty type, with certain teams their players. So
-- existing lines and blocks keep exactly the same helpers, and nothing is backfilled. The previous release ignores both
-- columns and reads the duty type.
-- No cache trigger changes: the "duties" triggers on duty_template_items fire on every column.

ALTER TABLE duty_template_items ADD COLUMN who TEXT;
ALTER TABLE duty_template_items ADD COLUMN assign_only INTEGER CHECK (assign_only IN (0, 1));

ALTER TABLE event_duties ADD COLUMN who TEXT;
ALTER TABLE event_duties ADD COLUMN assign_only INTEGER CHECK (assign_only IN (0, 1));
