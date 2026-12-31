CREATE UNIQUE INDEX IF NOT EXISTS native_member_one_pending_renewal ON renewal_requests(member_id) WHERE status='pending';
