CREATE TABLE IF NOT EXISTS playza_native_push_events(id TEXT PRIMARY KEY,recipient_id TEXT NOT NULL,kind TEXT NOT NULL,title TEXT NOT NULL,body TEXT NOT NULL,link TEXT,created_at TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',completed_at TEXT);
CREATE INDEX IF NOT EXISTS native_push_event_pending ON playza_native_push_events(status,created_at,id);
CREATE TABLE IF NOT EXISTS playza_native_push_deliveries(event_id TEXT NOT NULL,kind TEXT NOT NULL,device_key TEXT NOT NULL,user_id TEXT NOT NULL,session_hash TEXT NOT NULL,state TEXT NOT NULL,claimed_at TEXT NOT NULL,completed_at TEXT,PRIMARY KEY(event_id,kind,device_key));
CREATE TABLE IF NOT EXISTS playza_native_push_broadcasts(id TEXT PRIMARY KEY,actor_id TEXT NOT NULL,input_hash TEXT NOT NULL,queued INTEGER NOT NULL,created_at TEXT NOT NULL);
CREATE TRIGGER IF NOT EXISTS native_push_enqueue AFTER INSERT ON notifications
WHEN NEW.recipient_id IS NOT NULL AND NEW.id IS NOT NULL AND NEW.title IS NOT NULL AND NEW.created_at IS NOT NULL
BEGIN
 INSERT OR IGNORE INTO playza_native_push_events(id,recipient_id,kind,title,body,link,created_at)
 VALUES(NEW.id,NEW.recipient_id,coalesce(NEW.type,'notification'),NEW.title,coalesce(NEW.body,''),NEW.link,NEW.created_at);
END;
