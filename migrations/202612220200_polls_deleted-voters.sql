-- Votes and orders carry the number of the person or family they belong to. When a person is deleted, a new person may
-- get the same number and would take over the old vote or order. So the votes of a deleted person whom nobody else
-- votes with move to a number no person has (above 1,000,000,000): they still count, an order keeps its payment.
CREATE TRIGGER polls_person_deleted AFTER DELETE ON persons
WHEN EXISTS (SELECT 1 FROM poll_ballots WHERE unit_id = OLD.id)
BEGIN
  UPDATE poll_answers SET unit_id = 1000000000 + (SELECT b.rowid FROM poll_ballots b WHERE b.poll_id = poll_answers.poll_id AND b.unit_id = OLD.id)
   WHERE unit_id = OLD.id
     AND EXISTS (SELECT 1 FROM poll_ballots b WHERE b.poll_id = poll_answers.poll_id AND b.unit_id = OLD.id)
     AND NOT EXISTS (SELECT 1 FROM poll_voters v WHERE v.poll_id = poll_answers.poll_id AND v.unit_id = OLD.id AND v.person_id <> OLD.id);
  UPDATE poll_ballots SET unit_id = 1000000000 + rowid
   WHERE unit_id = OLD.id
     AND NOT EXISTS (SELECT 1 FROM poll_voters v WHERE v.poll_id = poll_ballots.poll_id AND v.unit_id = OLD.id AND v.person_id <> OLD.id);
END;

-- The same for votes of people deleted before this update
UPDATE poll_answers SET unit_id = 1000000000 + (SELECT b.rowid FROM poll_ballots b WHERE b.poll_id = poll_answers.poll_id AND b.unit_id = poll_answers.unit_id)
 WHERE unit_id < 1000000000
   AND EXISTS (SELECT 1 FROM poll_ballots b WHERE b.poll_id = poll_answers.poll_id AND b.unit_id = poll_answers.unit_id)
   AND NOT EXISTS (SELECT 1 FROM persons p WHERE p.id = poll_answers.unit_id)
   AND NOT EXISTS (SELECT 1 FROM poll_voters v WHERE v.poll_id = poll_answers.poll_id AND v.unit_id = poll_answers.unit_id);
UPDATE poll_ballots SET unit_id = 1000000000 + rowid
 WHERE unit_id < 1000000000
   AND NOT EXISTS (SELECT 1 FROM persons p WHERE p.id = poll_ballots.unit_id)
   AND NOT EXISTS (SELECT 1 FROM poll_voters v WHERE v.poll_id = poll_ballots.poll_id AND v.unit_id = poll_ballots.unit_id);
