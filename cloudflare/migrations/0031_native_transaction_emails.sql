CREATE TABLE IF NOT EXISTS playza_native_email_events(id TEXT PRIMARY KEY,recipient_id TEXT NOT NULL,kind TEXT NOT NULL,item TEXT,amount_piastres INTEGER,method TEXT,created_at TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',attempted_at TEXT,completed_at TEXT);
CREATE INDEX IF NOT EXISTS native_email_events_pending ON playza_native_email_events(status,created_at);
-- The sender never imports or replays old source queues; these triggers only
-- record post-migration events, and the delivery worker requires an activation cutoff.
CREATE TRIGGER IF NOT EXISTS native_welcome_email AFTER INSERT ON profiles
WHEN NEW.email IS NOT NULL AND NEW.created_at IS NOT NULL AND EXISTS(SELECT 1 FROM _playza_auth_users u WHERE u.id=NEW.id AND json_extract(u.record_json,'$.email_confirmed_at') IS NOT NULL)
BEGIN
 INSERT OR IGNORE INTO playza_native_email_events(id,recipient_id,kind,created_at) VALUES('welcome:'||NEW.id,NEW.id,'welcome',NEW.created_at);
END;
CREATE TRIGGER IF NOT EXISTS native_verified_match_email AFTER UPDATE OF status ON playza_manual_match_payments
WHEN OLD.status='pending' AND NEW.status='approved' AND NEW.payment_reference IS NOT NULL AND NEW.reviewed_at IS NOT NULL
BEGIN
 INSERT OR IGNORE INTO playza_native_email_events(id,recipient_id,kind,item,amount_piastres,method,created_at)
 VALUES('match:'||NEW.participant_id,NEW.user_id,'receipt','Match booking',NEW.amount_piastres,NEW.method,NEW.reviewed_at);
END;
CREATE TRIGGER IF NOT EXISTS native_verified_training_email AFTER UPDATE OF status ON playza_native_training_payments
WHEN OLD.status='pending' AND NEW.status='approved' AND NEW.payment_reference IS NOT NULL AND NEW.reviewed_at IS NOT NULL
BEGIN
 INSERT OR IGNORE INTO playza_native_email_events(id,recipient_id,kind,item,amount_piastres,method,created_at)
 VALUES('training:'||NEW.booking_id,NEW.user_id,'receipt','Training booking',NEW.amount_piastres,NEW.method,NEW.reviewed_at);
END;
CREATE TRIGGER IF NOT EXISTS native_verified_shop_email AFTER UPDATE OF status ON playza_native_shop_payments
WHEN OLD.status='pending' AND NEW.status='approved' AND NEW.payment_reference IS NOT NULL AND NEW.reviewed_at IS NOT NULL
BEGIN
 INSERT OR IGNORE INTO playza_native_email_events(id,recipient_id,kind,item,amount_piastres,method,created_at)
 SELECT 'shop:'||NEW.order_id,o.member_id,'receipt','Playza shop order',NEW.amount_piastres,NEW.method,NEW.reviewed_at FROM shop_orders o WHERE o.id=NEW.order_id AND o.member_id IS NOT NULL;
END;
CREATE TRIGGER IF NOT EXISTS native_verified_rent_email AFTER UPDATE OF pay_status ON friendly_game_rent_payments
WHEN OLD.pay_status='pending' AND NEW.pay_status='approved' AND NEW.member_id IS NOT NULL AND NEW.amount>0 AND NEW.pay_method IN('instapay','e_wallet')
BEGIN
 INSERT OR IGNORE INTO playza_native_email_events(id,recipient_id,kind,item,amount_piastres,method,created_at) VALUES('rent:'||NEW.id,NEW.member_id,'receipt','Court rent payment',round(NEW.amount*100),NEW.pay_method,strftime('%Y-%m-%dT%H:%M:%fZ','now'));
END;
CREATE TRIGGER IF NOT EXISTS native_wallet_booking_email AFTER INSERT ON playza_wallet_entries
WHEN NEW.kind='booking_debit' AND NEW.delta_piastres<0
BEGIN
 INSERT OR IGNORE INTO playza_native_email_events(id,recipient_id,kind,item,amount_piastres,method,created_at) VALUES('wallet:'||NEW.participant_id,NEW.user_id,'wallet','Match booking',-NEW.delta_piastres,'wallet',NEW.created_at);
END;
CREATE TRIGGER IF NOT EXISTS native_academy_payment_email AFTER INSERT ON payments
WHEN NEW.member_id IS NOT NULL AND NEW.amount>0
BEGIN
 INSERT OR IGNORE INTO playza_native_email_events(id,recipient_id,kind,item,amount_piastres,method,created_at) VALUES('academy:'||NEW.id,NEW.member_id,'receipt','Academy membership',round(NEW.amount*100),coalesce(NEW.method,'other'),coalesce(NEW.created_at,strftime('%Y-%m-%dT%H:%M:%fZ','now')));
END;
