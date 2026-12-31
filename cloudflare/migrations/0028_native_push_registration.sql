CREATE TABLE IF NOT EXISTS playza_native_push_sessions(kind TEXT NOT NULL CHECK(kind IN('web','mobile')),device_key TEXT NOT NULL,user_id TEXT NOT NULL,session_hash TEXT NOT NULL,updated_at TEXT NOT NULL,PRIMARY KEY(kind,device_key));
CREATE INDEX IF NOT EXISTS native_push_session_owner ON playza_native_push_sessions(user_id,session_hash);
CREATE UNIQUE INDEX IF NOT EXISTS native_push_endpoint ON push_subscriptions(endpoint);
CREATE TABLE IF NOT EXISTS mobile_push_tokens(token TEXT PRIMARY KEY,user_id TEXT NOT NULL,platform TEXT NOT NULL,updated_at TEXT NOT NULL);
