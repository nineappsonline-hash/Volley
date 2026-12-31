-- New runtime identity associations; original imported archives are unchanged.
CREATE TABLE IF NOT EXISTS playza_runtime_google_recovery (
  subject TEXT PRIMARY KEY NOT NULL,
  user_id TEXT UNIQUE NOT NULL REFERENCES _playza_auth_users(id),
  verified_email TEXT NOT NULL,
  linked_at TEXT NOT NULL
);
