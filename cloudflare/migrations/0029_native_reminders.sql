CREATE TABLE IF NOT EXISTS playza_native_training_reminders(booking_id TEXT NOT NULL,session_date TEXT NOT NULL,starts_at TEXT NOT NULL,reminded_at TEXT NOT NULL,PRIMARY KEY(booking_id,session_date,starts_at));
CREATE INDEX IF NOT EXISTS native_game_reminders ON friendly_game_participants(kickoff_reminded_at,kickoff_remind_opt_in,pay_status,game_id);
CREATE INDEX IF NOT EXISTS native_legacy_session_reminders ON session_bookings(session_reminded_at,status,session_id);
