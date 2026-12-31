CREATE UNIQUE INDEX IF NOT EXISTS native_academy_staff_scope ON academy_staff(academy_id,profile_id);
CREATE UNIQUE INDEX IF NOT EXISTS native_academy_member_details_scope ON academy_member_details(member_id);
CREATE UNIQUE INDEX IF NOT EXISTS native_academy_outreach_request ON academy_outreach(request_id);
CREATE UNIQUE INDEX IF NOT EXISTS native_notification_preferences_user ON notification_preferences(user_id);
CREATE TRIGGER IF NOT EXISTS native_notification_preferences_filter BEFORE INSERT ON notifications
WHEN EXISTS(SELECT 1 FROM notification_preferences p WHERE p.user_id=NEW.recipient_id AND ((substr(NEW.type,1,5)='game_' AND p.games=0) OR (NEW.type IN('payment','renewal') AND p.payments=0) OR (NEW.type IN('attendance','evaluation','training_reminder') AND p.training=0)))
BEGIN SELECT RAISE(IGNORE); END;
