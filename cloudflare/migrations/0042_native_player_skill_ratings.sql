-- Anonymous peer assessments; append-only history and revocations.
CREATE TABLE IF NOT EXISTS playza_player_skill_ratings (
 seq INTEGER PRIMARY KEY AUTOINCREMENT,
 id TEXT NOT NULL UNIQUE,
 game_id TEXT NOT NULL,
 rater_user_id TEXT NOT NULL, target_user_id TEXT NOT NULL,
 rater_participant_id TEXT NOT NULL, target_participant_id TEXT NOT NULL,
 sport TEXT NOT NULL CHECK(length(sport)>0 AND length(sport)<=60),
 level INTEGER NOT NULL CHECK(typeof(level)='integer' AND level BETWEEN 1 AND 5),
 game_date TEXT NOT NULL, start_time TEXT NOT NULL, duration_hours REAL NOT NULL CHECK(duration_hours>0 AND duration_hours<=24),
 game_end_ms INTEGER NOT NULL CHECK(game_end_ms>0),
 photo_path TEXT NOT NULL, created_at TEXT NOT NULL,
 CHECK(rater_user_id<>target_user_id AND rater_participant_id<>target_participant_id),
 UNIQUE(game_id,rater_user_id,target_user_id,sport)
);
CREATE INDEX IF NOT EXISTS player_skill_pair_history ON playza_player_skill_ratings(rater_user_id,target_user_id,sport,seq DESC);
CREATE INDEX IF NOT EXISTS player_skill_target ON playza_player_skill_ratings(target_user_id,sport,seq DESC);
CREATE TABLE IF NOT EXISTS playza_player_skill_revocations (
 rating_id TEXT PRIMARY KEY REFERENCES playza_player_skill_ratings(id),
 revoked_by TEXT NOT NULL, reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 500),
 revoked_at TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS player_skill_rating_no_update BEFORE UPDATE ON playza_player_skill_ratings BEGIN SELECT RAISE(ABORT,'SKILL_RATING_IMMUTABLE'); END;
CREATE TRIGGER IF NOT EXISTS player_skill_rating_no_delete BEFORE DELETE ON playza_player_skill_ratings BEGIN SELECT RAISE(ABORT,'SKILL_RATING_IMMUTABLE'); END;
CREATE TRIGGER IF NOT EXISTS player_skill_revocation_no_update BEFORE UPDATE ON playza_player_skill_revocations BEGIN SELECT RAISE(ABORT,'SKILL_REVOCATION_IMMUTABLE'); END;
CREATE TRIGGER IF NOT EXISTS player_skill_revocation_no_delete BEFORE DELETE ON playza_player_skill_revocations BEGIN SELECT RAISE(ABORT,'SKILL_REVOCATION_IMMUTABLE'); END;
CREATE TRIGGER IF NOT EXISTS player_skill_rating_chronological BEFORE INSERT ON playza_player_skill_ratings BEGIN
 SELECT RAISE(ABORT,'SKILL_RATING_OLDER_GAME') WHERE EXISTS(SELECT 1 FROM playza_player_skill_ratings prev WHERE prev.rater_user_id=NEW.rater_user_id AND prev.target_user_id=NEW.target_user_id AND prev.sport=NEW.sport AND prev.game_end_ms>=NEW.game_end_ms);
END;
