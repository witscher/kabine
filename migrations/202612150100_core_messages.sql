-- One-way messages (docs/dev/design.md, "Messages"): admins write to the whole club or to teams and groups, modules
-- to a list of accounts they choose (the creator of a poll to its voters, worker/module-api.ts). No replies.
-- Recipients are fixed when the message is sent; the sender is not among them and only sees how many have read it.
-- The nightly cleanup deletes messages after 90 days (worker/cron.ts); not in the export.
CREATE TABLE messages (
  id         INTEGER PRIMARY KEY,
  -- 'club', 'teams', or what a module sends ('poll')
  kind       TEXT NOT NULL,
  -- Name shown from persons ("First L."); gone with the person
  sender_id  INTEGER REFERENCES persons (id) ON DELETE SET NULL,
  -- What the message is about, after the sender's name: the team names, the poll's title; NULL for the whole club
  context    TEXT,
  body       TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 1000),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX messages_created ON messages (created_at);
CREATE INDEX messages_kind ON messages (kind, id);

CREATE TABLE message_recipients (
  account_id INTEGER NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  message_id INTEGER NOT NULL REFERENCES messages (id) ON DELETE CASCADE,
  read_at    TEXT,
  PRIMARY KEY (account_id, message_id)
) WITHOUT ROWID;
-- Read counts for the sender
CREATE INDEX message_recipients_message ON message_recipients (message_id, read_at);
