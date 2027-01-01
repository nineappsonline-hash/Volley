-- New registrations are private until explicit platform review. Existing academies are unaffected.
CREATE TABLE IF NOT EXISTS playza_native_academy_registrations (
 academy_id TEXT PRIMARY KEY, founder_id TEXT NOT NULL UNIQUE, status TEXT NOT NULL CHECK(status IN('pending','approved','rejected')),
 created_at TEXT NOT NULL, reviewed_at TEXT, reviewed_by TEXT, review_note TEXT
);
CREATE TABLE IF NOT EXISTS playza_native_academy_pool_claims (
 academy_id TEXT NOT NULL, venue_id TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN('pending','approved','rejected')),
 PRIMARY KEY(academy_id,venue_id)
);
CREATE TABLE IF NOT EXISTS playza_native_academy_setup_requests (
 request_id TEXT PRIMARY KEY, academy_id TEXT NOT NULL, actor_id TEXT NOT NULL, input_hash TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS playza_native_academy_platform_creates (
 request_id TEXT PRIMARY KEY, academy_id TEXT NOT NULL, actor_id TEXT NOT NULL, input_hash TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS playza_native_academy_join_requests (
 member_id TEXT PRIMARY KEY, academy_id TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN('pending','approved')),
 created_at TEXT NOT NULL, reviewed_at TEXT, reviewed_by TEXT
);
