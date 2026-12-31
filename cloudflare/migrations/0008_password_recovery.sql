-- Isolated D1 QA runtime. Do not apply to live data until account/session parity is approved.
CREATE TABLE IF NOT EXISTS playza_runtime_password_resets (
 token_hash TEXT PRIMARY KEY NOT NULL,
 user_id TEXT NOT NULL REFERENCES _playza_auth_users(id),
 requested_at TEXT NOT NULL,
 expires_at TEXT NOT NULL,
 used_at TEXT
);
CREATE INDEX IF NOT EXISTS playza_reset_user ON playza_runtime_password_resets(user_id,requested_at);
