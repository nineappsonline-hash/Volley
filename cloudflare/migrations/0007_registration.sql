-- Isolated registration validation database only; never run on live migration snapshot
-- before checking historical duplicate e-mails/usernames.
CREATE UNIQUE INDEX IF NOT EXISTS playza_registered_email_unique
 ON _playza_auth_users(lower(json_extract(record_json,'$.email')))
 WHERE json_extract(record_json,'$.email') IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS playza_registered_username_unique
 ON profiles(lower(username)) WHERE username IS NOT NULL;
