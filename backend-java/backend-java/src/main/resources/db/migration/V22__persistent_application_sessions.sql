-- Preserve currently usable sessions without reviving expired or revoked credentials.
UPDATE auth_sessions
SET expires_at = 'infinity'::timestamptz
WHERE revoked_at IS NULL AND expires_at > statement_timestamp()
  AND expires_at < 'infinity'::timestamptz
  AND EXISTS (SELECT 1 FROM users WHERE users.id = auth_sessions.user_id AND account_status = 'ACTIVE');
