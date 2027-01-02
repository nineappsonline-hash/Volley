-- One renewable lease across overlapping scheduled dispatch invocations; no external sends.
CREATE TABLE IF NOT EXISTS playza_native_push_dispatch_lock(id INTEGER PRIMARY KEY CHECK(id=1),owner TEXT NOT NULL,expires_at INTEGER NOT NULL);
