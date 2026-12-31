-- Authentication-only preview over the migrated snapshot. No business triggers.
CREATE TABLE IF NOT EXISTS playza_runtime_sessions (
  token_hash TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES _playza_auth_users(id),
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  revoked_at TEXT,
  provider TEXT NOT NULL DEFAULT 'email' CHECK(provider IN ('email','google'))
);
CREATE INDEX IF NOT EXISTS rt_session_user ON playza_runtime_sessions(user_id);
CREATE INDEX IF NOT EXISTS rt_account_email ON _playza_auth_users(lower(json_extract(record_json,'$.email')));
CREATE TABLE IF NOT EXISTS playza_runtime_login_limits (
  bucket_key TEXT NOT NULL,
  bucket_start INTEGER NOT NULL,
  attempts INTEGER NOT NULL CHECK(attempts>0),
  PRIMARY KEY(bucket_key,bucket_start)
);
