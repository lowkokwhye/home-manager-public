-- Ephemeral counters are deliberately not part of portable household backups.
CREATE TABLE IF NOT EXISTS household_write_limits (
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope TEXT NOT NULL CHECK (scope IN ('announcement-comments', 'shopping')),
  reset_at TIMESTAMPTZ NOT NULL,
  request_count INTEGER NOT NULL CHECK (request_count > 0),
  PRIMARY KEY (user_id, scope)
);
