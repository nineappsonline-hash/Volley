-- One-time D1 schema migration. Do not infer or backfill a project for legacy/imported tokens.
ALTER TABLE mobile_push_tokens ADD COLUMN firebase_project TEXT;
ALTER TABLE playza_native_push_sessions ADD COLUMN firebase_project TEXT;
CREATE INDEX IF NOT EXISTS native_push_project_scope ON playza_native_push_sessions(kind,firebase_project,user_id);
CREATE INDEX IF NOT EXISTS native_mobile_token_project_scope ON mobile_push_tokens(firebase_project,user_id);
