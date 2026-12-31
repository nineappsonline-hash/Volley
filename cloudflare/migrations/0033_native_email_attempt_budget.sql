-- Conservative rolling limits counted across reset and transactional sends.
-- Claims count even on an ambiguous provider failure; no raw addresses or tokens.
CREATE TABLE IF NOT EXISTS playza_native_email_attempts (
 id TEXT PRIMARY KEY, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS playza_native_email_attempts_created ON playza_native_email_attempts(created_at);
