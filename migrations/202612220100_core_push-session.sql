-- The session a device registered its push subscription with: signing the device out ends its notifications too.
-- Empty for subscriptions from before; the app fills it the next time it opens (src/push.ts, keepPushRegistered).
ALTER TABLE push_subscriptions ADD COLUMN session_id TEXT;
CREATE INDEX push_subscriptions_session ON push_subscriptions (session_id);
