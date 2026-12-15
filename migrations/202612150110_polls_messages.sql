-- Messages of a poll's creator to everyone who voted (core table messages, sent through worker/module-api.ts):
-- which poll a message belongs to, for the list with read counts on the poll page. Goes with the poll; the message
-- itself stays with its recipients (the poll's title as its context) until the cleanup after 90 days.
CREATE TABLE poll_messages (
  message_id INTEGER PRIMARY KEY REFERENCES messages (id) ON DELETE CASCADE,
  poll_id    INTEGER NOT NULL REFERENCES polls (id) ON DELETE CASCADE
);
CREATE INDEX poll_messages_poll ON poll_messages (poll_id);
