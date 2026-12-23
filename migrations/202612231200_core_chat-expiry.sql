-- Chats empty themselves after the days an admin chooses (Administration -> Club): up to this message number the
-- nightly run has removed everything, so messages nobody can open any more do not count as unread.
ALTER TABLE chat_state ADD COLUMN cleared_to INTEGER NOT NULL DEFAULT 0;
