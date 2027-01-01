
-- Player-selected refund request lifecycle; legacy cancellation rows remain
-- unresolved and never acquire an inferred method, destination or refund.
ALTER TABLE playza_wallet_cancellation_requests ADD COLUMN status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN('pending','approved','rejected','completed'));
ALTER TABLE playza_wallet_cancellation_requests ADD COLUMN resolution TEXT CHECK(resolution IN('wallet','external'));
ALTER TABLE playza_wallet_cancellation_requests ADD COLUMN destination_kind TEXT CHECK(destination_kind IN('instapay','e_wallet'));
ALTER TABLE playza_wallet_cancellation_requests ADD COLUMN destination_number TEXT;
ALTER TABLE playza_wallet_cancellation_requests ADD COLUMN total_piastres INTEGER CHECK(total_piastres IS NULL OR (typeof(total_piastres)='integer' AND total_piastres>0 AND total_piastres<=1000000000));
ALTER TABLE playza_wallet_cancellation_requests ADD COLUMN original_method TEXT CHECK(original_method IN('instapay','e_wallet','wallet'));
ALTER TABLE playza_wallet_cancellation_requests ADD COLUMN game_title TEXT;
ALTER TABLE playza_wallet_cancellation_requests ADD COLUMN game_date TEXT;
ALTER TABLE playza_wallet_cancellation_requests ADD COLUMN start_time TEXT;
ALTER TABLE playza_wallet_cancellation_requests ADD COLUMN cutoff_at TEXT;
ALTER TABLE playza_wallet_cancellation_requests ADD COLUMN payer_name TEXT;
ALTER TABLE playza_wallet_cancellation_requests ADD COLUMN reviewed_by TEXT;
ALTER TABLE playza_wallet_cancellation_requests ADD COLUMN reviewed_at TEXT;
ALTER TABLE playza_wallet_cancellation_requests ADD COLUMN completed_at TEXT;
ALTER TABLE playza_wallet_cancellation_requests ADD COLUMN review_reason TEXT;
ALTER TABLE playza_wallet_cancellation_requests ADD COLUMN approved_snapshot TEXT CHECK(approved_snapshot IS NULL OR json_valid(approved_snapshot));
ALTER TABLE playza_wallet_cancellation_requests ADD COLUMN proof_key TEXT;
ALTER TABLE playza_wallet_cancellation_requests ADD COLUMN proof_content_type TEXT CHECK(proof_content_type IN('image/jpeg','image/png','image/webp'));
CREATE INDEX IF NOT EXISTS wallet_cancel_status ON playza_wallet_cancellation_requests(status,requested_at);
CREATE INDEX IF NOT EXISTS wallet_cancel_owner ON playza_wallet_cancellation_requests(user_id,requested_at);
CREATE UNIQUE INDEX IF NOT EXISTS wallet_refund_proof_key ON playza_wallet_cancellation_requests(proof_key) WHERE proof_key IS NOT NULL;
-- A new request stores the payer's explicit choice, never guesses a destination.
CREATE TRIGGER IF NOT EXISTS wallet_request_choice_insert BEFORE INSERT ON playza_wallet_cancellation_requests WHEN NEW.resolution IS NOT NULL BEGIN
 SELECT RAISE(ABORT,'INVALID_REFUND_REQUEST') WHERE NEW.status<>'pending' OR NEW.total_piastres IS NULL OR NEW.original_method IS NULL OR NEW.cutoff_at IS NULL OR julianday(NEW.requested_at)>julianday(NEW.cutoff_at)
 OR NEW.game_title IS NULL OR NEW.game_date IS NULL OR NEW.start_time IS NULL
 OR (NEW.resolution='wallet' AND (NEW.destination_kind IS NOT NULL OR NEW.destination_number IS NOT NULL))
 OR (NEW.resolution='external' AND (NEW.original_method='wallet' OR NEW.destination_kind IS NULL OR NEW.destination_number IS NULL OR length(NEW.destination_number)<>11 OR NEW.destination_number NOT GLOB '01[0125][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]'));
END;
CREATE TRIGGER IF NOT EXISTS wallet_request_state_guard BEFORE UPDATE ON playza_wallet_cancellation_requests WHEN OLD.resolution IS NOT NULL OR NEW.resolution IS NOT NULL BEGIN
 SELECT RAISE(ABORT,'REFUND_REQUEST_IMMUTABLE') WHERE NEW.participant_id IS NOT OLD.participant_id OR NEW.user_id IS NOT OLD.user_id OR NEW.game_id IS NOT OLD.game_id OR NEW.requested_at IS NOT OLD.requested_at
 OR (OLD.resolution IS NOT NULL AND (NEW.resolution IS NOT OLD.resolution OR NEW.destination_kind IS NOT OLD.destination_kind OR NEW.destination_number IS NOT OLD.destination_number OR NEW.total_piastres IS NOT OLD.total_piastres OR NEW.original_method IS NOT OLD.original_method OR NEW.game_title IS NOT OLD.game_title OR NEW.game_date IS NOT OLD.game_date OR NEW.start_time IS NOT OLD.start_time OR NEW.cutoff_at IS NOT OLD.cutoff_at OR NEW.payer_name IS NOT OLD.payer_name))
 OR (OLD.approved_snapshot IS NOT NULL AND NEW.approved_snapshot IS NOT OLD.approved_snapshot)
 OR (OLD.reviewed_at IS NOT NULL AND (NEW.reviewed_by IS NOT OLD.reviewed_by OR NEW.reviewed_at IS NOT OLD.reviewed_at OR NEW.review_reason IS NOT OLD.review_reason))
 OR (OLD.proof_key IS NOT NULL AND (NEW.proof_key IS NOT OLD.proof_key OR NEW.proof_content_type IS NOT OLD.proof_content_type))
 OR OLD.status IN('rejected','completed')
 OR (OLD.status='pending' AND NEW.status='approved' AND (NEW.resolution<>'external' OR NEW.approved_snapshot IS NULL OR NEW.reviewed_by IS NULL OR NEW.reviewed_at IS NULL OR NOT EXISTS(SELECT 1 FROM playza_wallet_external_claims c WHERE c.participant_id=NEW.participant_id AND c.game_id=NEW.game_id AND c.user_id=NEW.user_id AND c.admin_id=NEW.reviewed_by AND c.total_piastres=NEW.total_piastres)))
 OR (NEW.status='rejected' AND (OLD.status<>'pending' OR NEW.reviewed_by IS NULL OR NEW.reviewed_at IS NULL OR length(trim(coalesce(NEW.review_reason,'')))=0))
 OR (NEW.status='completed' AND (NEW.completed_at IS NULL OR NOT EXISTS(SELECT 1 FROM playza_wallet_refunds f WHERE f.participant_id=NEW.participant_id AND f.game_id=NEW.game_id AND f.user_id=NEW.user_id AND f.resolution=NEW.resolution AND f.total_piastres=NEW.total_piastres)))
 OR (OLD.status='approved' AND NEW.status NOT IN('approved','completed'))
 OR (NEW.proof_key IS NOT NULL AND (NEW.resolution<>'external' OR NEW.status NOT IN('approved','completed') OR NEW.proof_content_type IS NULL))
 OR (NEW.status='pending' AND NEW.resolution IS NOT NULL AND (NEW.total_piastres IS NULL OR NEW.original_method IS NULL OR NEW.cutoff_at IS NULL OR julianday(NEW.requested_at)>julianday(NEW.cutoff_at) OR NEW.game_title IS NULL OR NEW.game_date IS NULL OR NEW.start_time IS NULL OR (NEW.resolution='wallet' AND (NEW.destination_kind IS NOT NULL OR NEW.destination_number IS NOT NULL)) OR (NEW.resolution='external' AND (NEW.original_method='wallet' OR NEW.destination_kind IS NULL OR NEW.destination_number IS NULL OR length(NEW.destination_number)<>11 OR NEW.destination_number NOT GLOB '01[0125][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]'))));
END;
CREATE TRIGGER IF NOT EXISTS wallet_request_no_delete BEFORE DELETE ON playza_wallet_cancellation_requests WHEN OLD.resolution IS NOT NULL BEGIN SELECT RAISE(ABORT,'REFUND_REQUEST_IMMUTABLE'); END;
-- An exclusive, fully reconciled external claim plus immutable approved payer
-- group snapshot constitutes a recorded outstanding liability. It is the only
-- new exception to the paid-seat deletion guard. Keep original protections
-- for all legacy/other payment workflows and exact group/receipt membership.
DROP TRIGGER IF EXISTS native_paid_participant_delete_guard;
CREATE TRIGGER native_paid_participant_delete_guard BEFORE DELETE ON friendly_game_participants
WHEN OLD.pay_method IN ('instapay','e_wallet','wallet','kashier') OR OLD.pay_receipt_url IS NOT NULL
 OR (OLD.pay_status='approved' AND coalesce(OLD.share_amount,0)>0)
BEGIN
 SELECT RAISE(ABORT,'PAYMENT_REVIEW_OR_REFUND_REQUIRED') WHERE
 NOT EXISTS(SELECT 1 FROM playza_wallet_refunds r WHERE r.participant_id=coalesce(OLD.sponsor_participant_id,OLD.id))
 AND NOT EXISTS(SELECT 1 FROM playza_wallet_cancellation_requests q JOIN playza_wallet_external_claims c ON c.participant_id=q.participant_id
 JOIN json_each(q.approved_snapshot) part WHERE q.participant_id=coalesce(OLD.sponsor_participant_id,OLD.id) AND q.status='approved' AND q.resolution='external'
 AND q.game_id=OLD.game_id AND c.game_id=q.game_id AND c.user_id=q.user_id AND c.admin_id=q.reviewed_by AND c.total_piastres=q.total_piastres
 AND c.source_receipt_reference=OLD.pay_receipt_url AND q.original_method=OLD.pay_method AND OLD.role='player' AND OLD.pay_status='approved' AND OLD.is_waitlisted=0
 AND json_extract(part.value,'$.id')=OLD.id AND json_extract(part.value,'$.memberId') IS OLD.member_id AND json_extract(part.value,'$.sponsorId') IS OLD.sponsor_participant_id AND json_extract(part.value,'$.sharePiastres')=round(OLD.share_amount*100))
 AND NOT EXISTS(SELECT 1 FROM playza_manual_match_payments m WHERE m.participant_id=coalesce(OLD.sponsor_participant_id,OLD.id) AND m.status='rejected'
 AND OLD.pay_status='pending' AND OLD.pay_method=m.method AND OLD.pay_receipt_url=m.receipt_key)
 AND NOT(OLD.pay_status='unpaid' AND OLD.pay_method='kashier' AND EXISTS(SELECT 1 FROM kashier_orders o WHERE o.target_id=coalesce(OLD.sponsor_participant_id,OLD.id) AND o.request_key LIKE 'rt:%' AND o.mode='test' AND o.status='expired' AND o.transaction_id IS NULL));
END;
