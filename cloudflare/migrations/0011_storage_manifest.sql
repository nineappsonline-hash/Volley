-- Private migration provenance; no generic browser or public listing route.
CREATE TABLE IF NOT EXISTS _playza_migration_storage_objects(
 id TEXT PRIMARY KEY NOT NULL,bucket_id TEXT NOT NULL,object_name TEXT NOT NULL,
 owner_id TEXT,source_record_json TEXT NOT NULL CHECK(json_valid(source_record_json)),
 source_sha256 TEXT,verified_bytes INTEGER,verified_content_type TEXT,verified_at TEXT,
 UNIQUE(bucket_id,object_name)
);
CREATE TABLE IF NOT EXISTS _playza_migration_storage_buckets(
 id TEXT PRIMARY KEY NOT NULL,record_json TEXT NOT NULL CHECK(json_valid(record_json))
);
CREATE TABLE IF NOT EXISTS _playza_migration_public_media(
 source_url TEXT PRIMARY KEY NOT NULL,source_project TEXT NOT NULL,bucket_id TEXT NOT NULL,
 object_name TEXT NOT NULL,r2_key TEXT UNIQUE NOT NULL,sha256 TEXT NOT NULL,bytes INTEGER NOT NULL,
 content_type TEXT NOT NULL,verified_at TEXT
);
CREATE TABLE IF NOT EXISTS _playza_migration_receipt_ref_map(
 participant_id TEXT PRIMARY KEY NOT NULL,root_participant_id TEXT NOT NULL,payer_id TEXT NOT NULL,
 old_reference TEXT NOT NULL,new_reference TEXT NOT NULL,source_sha256 TEXT NOT NULL,
 migrated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
