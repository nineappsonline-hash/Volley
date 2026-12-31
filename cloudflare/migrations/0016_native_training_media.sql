CREATE TABLE IF NOT EXISTS playza_native_training_media(
 id TEXT PRIMARY KEY NOT NULL, academy_id TEXT NOT NULL, owner_id TEXT NOT NULL, object_key TEXT NOT NULL UNIQUE,
 kind TEXT NOT NULL CHECK(kind IN('image','video')), content_type TEXT NOT NULL,
 byte_length INTEGER NOT NULL CHECK(typeof(byte_length)='integer' AND byte_length BETWEEN 1 AND 52428800),
 sha256 TEXT NOT NULL CHECK(length(sha256)=64), created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS playza_native_training_media_academy ON playza_native_training_media(academy_id,created_at);
CREATE TABLE IF NOT EXISTS playza_native_training_program_requests(
 user_id TEXT NOT NULL, request_id TEXT NOT NULL, program_id TEXT NOT NULL, input_hash TEXT NOT NULL,
 PRIMARY KEY(user_id,request_id)
);
