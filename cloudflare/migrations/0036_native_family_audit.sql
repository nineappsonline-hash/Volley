-- Keep an idempotency/audit record of guardian-initiated—and platform-admin—
-- family operations. No names, email addresses, phone numbers or dates of birth.
CREATE TABLE IF NOT EXISTS playza_family_audit (
 id TEXT PRIMARY KEY, actor_id TEXT NOT NULL, guardian_id TEXT NOT NULL,
 child_id TEXT NOT NULL, action TEXT NOT NULL, request_hash TEXT NOT NULL,
 created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS playza_family_audit_guardian ON playza_family_audit(guardian_id,created_at);
CREATE INDEX IF NOT EXISTS playza_family_guardian_lookup ON profiles(guardian_id);
