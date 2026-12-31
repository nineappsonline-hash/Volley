ALTER TABLE playza_runtime_sessions ADD COLUMN provider TEXT NOT NULL DEFAULT 'email' CHECK(provider IN ('email','google'));
CREATE UNIQUE INDEX IF NOT EXISTS rt_provider_subject ON _playza_auth_identities(
  json_extract(record_json,'$.provider'),
  coalesce(json_extract(record_json,'$.provider_id'),json_extract(record_json,'$.identity_data.sub'))
);
