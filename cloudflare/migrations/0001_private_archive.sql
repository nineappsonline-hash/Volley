-- Private staging archives. Never expose these through a generic REST endpoint.
-- Saved Supabase sessions/recovery tokens are archival data, not active D1 sessions.
CREATE TABLE IF NOT EXISTS _playza_auth_users (
  id TEXT PRIMARY KEY NOT NULL,
  record_json TEXT NOT NULL CHECK (json_valid(record_json)),
  imported_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS _playza_auth_identities (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  record_json TEXT NOT NULL CHECK (json_valid(record_json)),
  imported_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES _playza_auth_users(id)
);
CREATE INDEX IF NOT EXISTS _playza_auth_identity_user ON _playza_auth_identities(user_id);
CREATE TABLE IF NOT EXISTS _playza_migration_audit (
  id TEXT PRIMARY KEY,
  details TEXT NOT NULL,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);
