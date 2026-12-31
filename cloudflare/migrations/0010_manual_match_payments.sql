-- Apply only to a reconciled Playza native D1 database.
CREATE TABLE IF NOT EXISTS playza_runtime_receipt_hashes(
 object_key TEXT PRIMARY KEY REFERENCES playza_runtime_uploads(object_key),
 owner_id TEXT NOT NULL,
 sha256 TEXT NOT NULL CHECK(length(sha256)=64)
);
CREATE INDEX IF NOT EXISTS runtime_receipt_digest ON playza_runtime_receipt_hashes(sha256);
CREATE TABLE IF NOT EXISTS playza_manual_match_payments(
 participant_id TEXT PRIMARY KEY NOT NULL,
 game_id TEXT NOT NULL,
 user_id TEXT NOT NULL REFERENCES _playza_auth_users(id),
 method TEXT NOT NULL CHECK(method IN('instapay','e_wallet')),
 receipt_key TEXT NOT NULL UNIQUE,
 receipt_sha256 TEXT,
 amount_piastres INTEGER NOT NULL CHECK(typeof(amount_piastres)='integer' AND amount_piastres>0 AND amount_piastres<=1000000000),
 status TEXT NOT NULL CHECK(status IN('pending','approved','rejected')),
 created_at TEXT NOT NULL,
 reviewed_at TEXT,
 reviewed_by TEXT,
 payment_reference TEXT,
 review_reason TEXT,
 CHECK((status='pending' AND reviewed_at IS NULL AND reviewed_by IS NULL AND payment_reference IS NULL)
   OR (status='approved' AND reviewed_at IS NOT NULL AND reviewed_by IS NOT NULL AND payment_reference IS NOT NULL AND length(trim(payment_reference))>0)
   OR (status='rejected' AND reviewed_at IS NOT NULL AND reviewed_by IS NOT NULL AND payment_reference IS NULL AND review_reason IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS native_manual_reference ON playza_manual_match_payments(lower(payment_reference)) WHERE payment_reference IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS native_manual_digest ON playza_manual_match_payments(receipt_sha256) WHERE receipt_sha256 IS NOT NULL AND status<>'rejected';
CREATE INDEX IF NOT EXISTS native_manual_game_user ON playza_manual_match_payments(game_id,user_id,status);
CREATE TRIGGER IF NOT EXISTS native_manual_no_delete BEFORE DELETE ON playza_manual_match_payments BEGIN SELECT RAISE(ABORT,'MANUAL_PAYMENT_IMMUTABLE'); END;
CREATE TRIGGER IF NOT EXISTS native_manual_review_guard BEFORE UPDATE ON playza_manual_match_payments
BEGIN
 SELECT RAISE(ABORT,'PAYMENT_REFERENCE_ALREADY_USED') WHERE NEW.status='approved' AND (EXISTS(SELECT 1 FROM playza_wallet_refunds r WHERE lower(r.original_payment_reference)=lower(NEW.payment_reference) AND r.participant_id<>NEW.participant_id) OR EXISTS(SELECT 1 FROM playza_wallet_external_claims c WHERE lower(c.original_payment_reference)=lower(NEW.payment_reference) AND c.participant_id<>NEW.participant_id));
 SELECT RAISE(ABORT,'MANUAL_PAYMENT_IMMUTABLE') WHERE OLD.status<>'pending' OR NEW.status NOT IN('approved','rejected')
 OR NEW.participant_id IS NOT OLD.participant_id OR NEW.game_id IS NOT OLD.game_id OR NEW.user_id IS NOT OLD.user_id
 OR NEW.method IS NOT OLD.method OR NEW.receipt_key IS NOT OLD.receipt_key OR NEW.receipt_sha256 IS NOT OLD.receipt_sha256
 OR NEW.amount_piastres IS NOT OLD.amount_piastres OR NEW.created_at IS NOT OLD.created_at;
END;
-- A paid, pending, wallet-funded, or externally claimed participant can be
-- removed only after an immutable refund or rejection for its payer group.
-- This guards ALL native SQL deletion paths, not just the visible admin UI.
CREATE TRIGGER IF NOT EXISTS native_paid_participant_delete_guard BEFORE DELETE ON friendly_game_participants
WHEN OLD.pay_method IN ('instapay','e_wallet','wallet','kashier') OR OLD.pay_receipt_url IS NOT NULL
 OR (OLD.pay_status='approved' AND coalesce(OLD.share_amount,0)>0)
BEGIN
 SELECT RAISE(ABORT,'PAYMENT_REVIEW_OR_REFUND_REQUIRED') WHERE
 NOT EXISTS(SELECT 1 FROM playza_wallet_refunds r WHERE r.participant_id=coalesce(OLD.sponsor_participant_id,OLD.id))
 AND NOT EXISTS(SELECT 1 FROM playza_manual_match_payments m WHERE m.participant_id=coalesce(OLD.sponsor_participant_id,OLD.id) AND m.status='rejected'
 AND OLD.pay_status='pending' AND OLD.pay_method=m.method AND OLD.pay_receipt_url=m.receipt_key)
 AND NOT(OLD.pay_status='unpaid' AND OLD.pay_method='kashier' AND EXISTS(SELECT 1 FROM kashier_orders o WHERE o.target_id=coalesce(OLD.sponsor_participant_id,OLD.id) AND o.request_key LIKE 'rt:%' AND o.mode='test' AND o.status='expired' AND o.transaction_id IS NULL));
END;
-- A paid row must retain proof, booked amount, ownership, sponsorship, status
-- and method. In-place edits cannot zero a payment to bypass deletion guard.
CREATE TRIGGER IF NOT EXISTS native_paid_participant_update_guard BEFORE UPDATE ON friendly_game_participants
WHEN OLD.pay_method IN ('instapay','e_wallet','wallet','kashier') OR OLD.pay_receipt_url IS NOT NULL
 OR (OLD.pay_status='approved' AND coalesce(OLD.share_amount,0)>0)
BEGIN
 SELECT RAISE(ABORT,'PAID_BOOKING_IMMUTABLE') WHERE NEW.id IS NOT OLD.id OR NEW.game_id IS NOT OLD.game_id
 OR NEW.member_id IS NOT OLD.member_id OR NEW.sponsor_participant_id IS NOT OLD.sponsor_participant_id OR NEW.role IS NOT OLD.role
 OR NEW.share_amount IS NOT OLD.share_amount OR NEW.pay_method IS NOT OLD.pay_method OR NEW.pay_receipt_url IS NOT OLD.pay_receipt_url
 OR NEW.is_waitlisted IS NOT OLD.is_waitlisted
 OR (NEW.pay_status IS NOT OLD.pay_status AND NOT (OLD.pay_status='pending' AND NEW.pay_status='approved'
  AND EXISTS(SELECT 1 FROM playza_manual_match_payments m WHERE m.participant_id=coalesce(OLD.sponsor_participant_id,OLD.id) AND m.status='approved'
    AND m.method=OLD.pay_method AND m.receipt_key=OLD.pay_receipt_url))
  AND NOT(OLD.pay_status='unpaid' AND NEW.pay_status='approved' AND OLD.pay_method='kashier' AND EXISTS(SELECT 1 FROM kashier_orders o
    WHERE o.target_id=coalesce(OLD.sponsor_participant_id,OLD.id) AND o.mode='test' AND o.request_key LIKE 'rt:%' AND o.status='processing' AND o.transaction_id IS NOT NULL))
  AND NOT(OLD.pay_status='unpaid' AND NEW.pay_status='approved' AND OLD.pay_method='kashier' AND EXISTS(SELECT 1 FROM kashier_orders o
    WHERE o.target_id=coalesce(OLD.sponsor_participant_id,OLD.id) AND o.mode='test' AND o.request_key LIKE 'rt:%' AND o.status='paid' AND o.transaction_id IS NOT NULL)));
END;
-- Full game cancellation must never strand payment obligations.
CREATE TRIGGER IF NOT EXISTS native_game_cancel_payment_guard BEFORE UPDATE OF status ON friendly_games
WHEN NEW.status='cancelled' AND OLD.status<>'cancelled'
BEGIN
 SELECT RAISE(ABORT,'GAME_HAS_UNRESOLVED_PAYMENTS') WHERE EXISTS(
 SELECT 1 FROM friendly_game_participants p WHERE p.game_id=OLD.id AND
 (p.pay_method IN('instapay','e_wallet','wallet','kashier') OR p.pay_receipt_url IS NOT NULL OR (p.pay_status='approved' AND coalesce(p.share_amount,0)>0)))
 OR EXISTS(SELECT 1 FROM playza_manual_match_payments m WHERE m.game_id=OLD.id AND m.status IN('pending','approved') AND NOT EXISTS(SELECT 1 FROM playza_wallet_refunds r WHERE r.participant_id=m.participant_id))
 OR EXISTS(SELECT 1 FROM friendly_game_rent_payments rent WHERE rent.game_id=OLD.id AND
 (rent.pay_status IN('pending','approved') OR rent.pay_receipt_url IS NOT NULL))
 OR EXISTS(SELECT 1 FROM playza_wallet_external_claims c WHERE c.game_id=OLD.id AND NOT EXISTS(SELECT 1 FROM playza_wallet_refunds r WHERE r.participant_id=c.participant_id))
 OR EXISTS(SELECT 1 FROM kashier_orders o WHERE o.mode='live' AND o.status IN('pending','processing','paid','review_required') AND (json_extract(CASE WHEN json_valid(o.details) THEN o.details ELSE '{}' END,'$.game_id')=OLD.id OR o.target_id=OLD.id));
END;
CREATE TRIGGER IF NOT EXISTS native_game_no_delete BEFORE DELETE ON friendly_games BEGIN SELECT RAISE(ABORT,'GAME_CANCELLATION_REQUIRED'); END;
