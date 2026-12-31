-- Apply only to the runtime validation database until all cutover gates pass.
CREATE TABLE IF NOT EXISTS playza_runtime_sessions (
  token_hash TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES _playza_auth_users(id),
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS rt_session_user ON playza_runtime_sessions(user_id);
CREATE INDEX IF NOT EXISTS rt_account_email ON _playza_auth_users(lower(json_extract(record_json,'$.email')));
CREATE TABLE IF NOT EXISTS playza_runtime_login_limits (
  bucket_key TEXT NOT NULL,
  bucket_start INTEGER NOT NULL,
  attempts INTEGER NOT NULL CHECK(attempts>0),
  PRIMARY KEY(bucket_key,bucket_start)
);
CREATE TABLE IF NOT EXISTS playza_runtime_booking_requests (
  user_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  game_id TEXT NOT NULL,
  participant_id TEXT NOT NULL,
  input_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY(user_id,request_id)
);
CREATE TABLE IF NOT EXISTS playza_runtime_assert (
  id INTEGER PRIMARY KEY CHECK(id=1),
  ok INTEGER NOT NULL CHECK(ok=1)
);
CREATE TABLE IF NOT EXISTS playza_runtime_uploads (
  object_key TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  content_type TEXT NOT NULL,
  byte_length INTEGER NOT NULL CHECK(byte_length>0),
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS playza_runtime_outbox (
  event_key TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  payload TEXT NOT NULL CHECK(json_valid(payload)),
  created_at TEXT NOT NULL,
  delivered_at TEXT
);
CREATE TABLE IF NOT EXISTS playza_runtime_receipt_claims (
  object_key TEXT PRIMARY KEY REFERENCES playza_runtime_uploads(object_key),
  participant_id TEXT NOT NULL,
  user_id TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS rt_participant_id ON friendly_game_participants(id);
CREATE UNIQUE INDEX IF NOT EXISTS rt_game_member ON friendly_game_participants(game_id,member_id) WHERE member_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS rt_order_id ON kashier_orders(id);
CREATE UNIQUE INDEX IF NOT EXISTS rt_transaction_id ON kashier_orders(mode,transaction_id) WHERE transaction_id IS NOT NULL;
CREATE TRIGGER IF NOT EXISTS rt_capacity_guard BEFORE INSERT ON friendly_game_participants
BEGIN
  SELECT RAISE(ABORT,'WAITLIST_DISABLED') WHERE NEW.is_waitlisted IS NOT 0;
  SELECT RAISE(ABORT,'GAME_UNAVAILABLE') WHERE NOT EXISTS(
    SELECT 1 FROM friendly_games WHERE id=NEW.game_id AND status IN ('open','full')
  );
  SELECT RAISE(ABORT,'GAME_UNPUBLISHED') WHERE NOT EXISTS(
    SELECT 1 FROM friendly_games g WHERE g.id=NEW.game_id AND (
      g.creation_payment_approved=1 OR (NEW.role='organizer' AND NEW.member_id=g.creator_id) OR
      EXISTS(SELECT 1 FROM friendly_game_participants p WHERE p.id=NEW.sponsor_participant_id AND p.game_id=g.id AND p.role='organizer' AND p.member_id=g.creator_id)
    )
  );
  SELECT RAISE(ABORT,'GAME_FULL') WHERE (
    SELECT count(*) FROM friendly_game_participants WHERE game_id=NEW.game_id AND is_waitlisted=0
  ) >= (SELECT max_players FROM friendly_games WHERE id=NEW.game_id);
END;
