CREATE TABLE IF NOT EXISTS playza_native_venue_media(id TEXT PRIMARY KEY,draft_hash TEXT NOT NULL,venue_id TEXT,object_key TEXT NOT NULL UNIQUE,content_type TEXT NOT NULL,byte_length INTEGER NOT NULL,sha256 TEXT NOT NULL,created_at TEXT NOT NULL,expires_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS native_venue_media_scope ON playza_native_venue_media(venue_id,id);
CREATE TABLE IF NOT EXISTS playza_native_venue_photo_limits(key TEXT NOT NULL,window INTEGER NOT NULL,attempts INTEGER NOT NULL,expires_at TEXT NOT NULL,PRIMARY KEY(key,window));
CREATE TABLE IF NOT EXISTS playza_native_venue_requests(request_id TEXT PRIMARY KEY,user_id TEXT NOT NULL,venue_id TEXT NOT NULL,input_hash TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS playza_native_owner_claims(id TEXT PRIMARY KEY,owner_id TEXT NOT NULL,venue_id TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN('pending','approved','rejected')),created_at TEXT NOT NULL,UNIQUE(owner_id,venue_id));
