CREATE TABLE IF NOT EXISTS playza_native_training_requests(
 user_id TEXT NOT NULL, request_id TEXT NOT NULL, booking_id TEXT NOT NULL UNIQUE,
 input_hash TEXT NOT NULL CHECK(length(input_hash)=64), created_at TEXT NOT NULL,
 PRIMARY KEY(user_id,request_id)
);
CREATE TABLE IF NOT EXISTS playza_native_training_payments(
 booking_id TEXT PRIMARY KEY NOT NULL, user_id TEXT NOT NULL, receipt_key TEXT NOT NULL UNIQUE,
 receipt_sha256 TEXT NOT NULL CHECK(length(receipt_sha256)=64), method TEXT NOT NULL CHECK(method IN ('instapay','e_wallet')),
 amount_piastres INTEGER NOT NULL CHECK(typeof(amount_piastres)='integer' AND amount_piastres>0 AND amount_piastres<=1000000000),
 status TEXT NOT NULL CHECK(status IN('pending','approved','rejected')), created_at TEXT NOT NULL,
 reviewed_at TEXT, reviewer_id TEXT, payment_reference TEXT, review_reason TEXT,
 CHECK((status='pending' AND reviewed_at IS NULL AND reviewer_id IS NULL AND payment_reference IS NULL)
 OR (status='approved' AND reviewed_at IS NOT NULL AND reviewer_id IS NOT NULL AND length(trim(payment_reference))>0)
 OR (status='rejected' AND reviewed_at IS NOT NULL AND reviewer_id IS NOT NULL AND payment_reference IS NULL AND length(trim(review_reason))>0))
);
CREATE UNIQUE INDEX IF NOT EXISTS native_training_digest ON playza_native_training_payments(receipt_sha256) WHERE status<>'rejected';
CREATE UNIQUE INDEX IF NOT EXISTS native_training_reference ON playza_native_training_payments(lower(payment_reference)) WHERE payment_reference IS NOT NULL;
-- A receipt that has already entered a different payment flow cannot be
-- reused by giving the same image a new filename. Legacy duplicate claims
-- remain visible but not eligible for a new claim.
CREATE TRIGGER IF NOT EXISTS native_claim_cross_domain_digest BEFORE INSERT ON playza_runtime_receipt_claims
BEGIN
 SELECT RAISE(ABORT,'RECEIPT_ALREADY_CLAIMED') WHERE EXISTS(
 SELECT 1 FROM playza_runtime_receipt_hashes newh JOIN playza_runtime_receipt_hashes oldh ON oldh.sha256=newh.sha256
 JOIN playza_runtime_receipt_claims c ON c.object_key=oldh.object_key
 WHERE newh.object_key=NEW.object_key AND (c.participant_id<>NEW.participant_id OR c.user_id<>NEW.user_id OR c.object_key<>NEW.object_key));
END;
CREATE TRIGGER IF NOT EXISTS native_training_immutable_delete BEFORE DELETE ON playza_native_training_payments
BEGIN SELECT RAISE(ABORT,'TRAINING_PAYMENT_IMMUTABLE'); END;
CREATE TRIGGER IF NOT EXISTS native_training_immutable_review BEFORE UPDATE ON playza_native_training_payments
BEGIN
 SELECT RAISE(ABORT,'TRAINING_PAYMENT_IMMUTABLE') WHERE OLD.status<>'pending' OR NEW.status NOT IN('approved','rejected')
 OR NEW.booking_id IS NOT OLD.booking_id OR NEW.user_id IS NOT OLD.user_id OR NEW.receipt_key IS NOT OLD.receipt_key
 OR NEW.receipt_sha256 IS NOT OLD.receipt_sha256 OR NEW.method IS NOT OLD.method OR NEW.amount_piastres IS NOT OLD.amount_piastres OR NEW.created_at IS NOT OLD.created_at;
 SELECT RAISE(ABORT,'PAYMENT_REFERENCE_ALREADY_USED') WHERE NEW.status='approved' AND (
 EXISTS(SELECT 1 FROM playza_manual_match_payments m WHERE lower(m.payment_reference)=lower(NEW.payment_reference))
 OR EXISTS(SELECT 1 FROM playza_wallet_refunds r WHERE lower(r.original_payment_reference)=lower(NEW.payment_reference) OR lower(r.transfer_reference)=lower(NEW.payment_reference))
 OR EXISTS(SELECT 1 FROM playza_wallet_external_claims c WHERE lower(c.original_payment_reference)=lower(NEW.payment_reference)));
END;
CREATE TRIGGER IF NOT EXISTS native_training_reference_match_guard BEFORE UPDATE ON playza_manual_match_payments
WHEN NEW.status='approved'
BEGIN SELECT RAISE(ABORT,'PAYMENT_REFERENCE_ALREADY_USED') WHERE EXISTS(SELECT 1 FROM playza_native_training_payments t WHERE lower(t.payment_reference)=lower(NEW.payment_reference)); END;
CREATE TRIGGER IF NOT EXISTS native_training_reference_wallet_guard BEFORE INSERT ON playza_wallet_refunds
BEGIN SELECT RAISE(ABORT,'PAYMENT_REFERENCE_ALREADY_USED') WHERE EXISTS(SELECT 1 FROM playza_native_training_payments t WHERE lower(t.payment_reference)=lower(NEW.original_payment_reference) OR lower(t.payment_reference)=lower(NEW.transfer_reference)); END;
CREATE TRIGGER IF NOT EXISTS native_training_reference_claim_guard BEFORE INSERT ON playza_wallet_external_claims
BEGIN SELECT RAISE(ABORT,'PAYMENT_REFERENCE_ALREADY_USED') WHERE EXISTS(SELECT 1 FROM playza_native_training_payments t WHERE lower(t.payment_reference)=lower(NEW.original_payment_reference)); END;
CREATE TRIGGER IF NOT EXISTS native_training_paid_delete BEFORE DELETE ON academy_training_bookings
WHEN OLD.status IN ('submitted','approved') AND (coalesce(OLD.amount,0)>0 OR OLD.receipt_path IS NOT NULL)
BEGIN SELECT RAISE(ABORT,'TRAINING_PAYMENT_RECONCILIATION_REQUIRED'); END;
CREATE TRIGGER IF NOT EXISTS native_training_paid_update BEFORE UPDATE ON academy_training_bookings
WHEN OLD.status IN ('submitted','approved') AND (coalesce(OLD.amount,0)>0 OR OLD.receipt_path IS NOT NULL)
BEGIN
 SELECT RAISE(ABORT,'TRAINING_PAYMENT_IMMUTABLE') WHERE NEW.id IS NOT OLD.id OR NEW.member_id IS NOT OLD.member_id OR NEW.program_id IS NOT OLD.program_id OR NEW.amount IS NOT OLD.amount OR NEW.kind IS NOT OLD.kind OR NEW.receipt_path IS NOT OLD.receipt_path OR NEW.pay_method IS NOT OLD.pay_method OR NEW.details IS NOT OLD.details OR NEW.registered_on IS NOT OLD.registered_on OR NEW.expires_on IS NOT OLD.expires_on OR NEW.hold_until IS NOT OLD.hold_until
 OR (NEW.status IS NOT OLD.status AND NOT(OLD.status='submitted' AND NEW.status IN('approved','rejected') AND EXISTS(SELECT 1 FROM playza_native_training_payments p WHERE p.booking_id=OLD.id AND p.user_id=OLD.member_id AND p.receipt_key=OLD.receipt_path AND p.status=NEW.status)));
END;
