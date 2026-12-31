CREATE UNIQUE INDEX IF NOT EXISTS native_academy_checkin_scope ON academy_booking_checkins(booking_id,session_date,starts_at);
