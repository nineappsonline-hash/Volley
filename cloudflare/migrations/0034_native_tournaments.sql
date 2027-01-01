-- Replays are scoped to a verified organizer and payload, not the client.
-- Keep requests after deletions to prevent retries from recreating records.
CREATE TABLE IF NOT EXISTS playza_tournament_requests (
 actor_id TEXT NOT NULL,
 request_id TEXT NOT NULL,
 academy_id TEXT,
 action TEXT NOT NULL,
 request_hash TEXT NOT NULL,
 result_json TEXT NOT NULL,
 created_at TEXT NOT NULL,
 PRIMARY KEY(actor_id,request_id)
);
