CREATE TABLE IF NOT EXISTS playza_native_academy_adjustments(request_id TEXT PRIMARY KEY,academy_id TEXT NOT NULL,member_id TEXT NOT NULL,input_hash TEXT NOT NULL,ledger_id TEXT NOT NULL UNIQUE,refund_reference TEXT,created_at TEXT NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS native_academy_adjustment_reference ON playza_native_academy_adjustments(lower(refund_reference)) WHERE refund_reference IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS native_academy_adjustment_ledger ON academy_member_ledger(request_id) WHERE request_id IS NOT NULL;
CREATE TRIGGER IF NOT EXISTS native_academy_adjustment_immutable_update BEFORE UPDATE ON academy_member_ledger WHEN OLD.request_id IS NOT NULL BEGIN SELECT RAISE(ABORT,'ACADEMY_LEDGER_IMMUTABLE'); END;
CREATE TRIGGER IF NOT EXISTS native_academy_adjustment_immutable_delete BEFORE DELETE ON academy_member_ledger WHEN OLD.request_id IS NOT NULL BEGIN SELECT RAISE(ABORT,'ACADEMY_LEDGER_IMMUTABLE'); END;
DROP TRIGGER IF EXISTS native_training_paid_update;
CREATE TRIGGER native_training_paid_update BEFORE UPDATE ON academy_training_bookings
WHEN OLD.status IN ('submitted','approved') AND (coalesce(OLD.amount,0)>0 OR OLD.receipt_path IS NOT NULL)
BEGIN
 SELECT RAISE(ABORT,'TRAINING_PAYMENT_IMMUTABLE') WHERE NEW.id IS NOT OLD.id OR NEW.member_id IS NOT OLD.member_id OR NEW.program_id IS NOT OLD.program_id OR NEW.amount IS NOT OLD.amount OR NEW.kind IS NOT OLD.kind OR NEW.receipt_path IS NOT OLD.receipt_path OR NEW.pay_method IS NOT OLD.pay_method OR NEW.details IS NOT OLD.details OR NEW.registered_on IS NOT OLD.registered_on OR NEW.expires_on IS NOT OLD.expires_on OR NEW.hold_until IS NOT OLD.hold_until
 OR (NEW.status IS NOT OLD.status AND NOT(OLD.status='submitted' AND NEW.status IN('approved','rejected') AND EXISTS(SELECT 1 FROM playza_native_training_payments p WHERE p.booking_id=OLD.id AND p.user_id=OLD.member_id AND p.receipt_key=OLD.receipt_path AND p.status=NEW.status))
 AND NOT(OLD.status='approved' AND NEW.status='cancelled' AND EXISTS(SELECT 1 FROM academy_member_ledger l JOIN playza_native_academy_adjustments a ON a.ledger_id=l.id AND a.request_id=l.request_id JOIN academy_training_programs p ON p.id=OLD.program_id WHERE l.booking_id=OLD.id AND l.member_id=OLD.member_id AND l.academy_id=p.academy_id AND l.kind='cancel')));
END;
CREATE TRIGGER IF NOT EXISTS native_academy_refund_reference_guard BEFORE INSERT ON playza_native_academy_adjustments WHEN NEW.refund_reference IS NOT NULL
BEGIN SELECT RAISE(ABORT,'PAYMENT_REFERENCE_ALREADY_USED') WHERE EXISTS(SELECT 1 FROM playza_wallet_refunds r WHERE lower(r.transfer_reference)=lower(NEW.refund_reference) OR lower(r.original_payment_reference)=lower(NEW.refund_reference))
 OR EXISTS(SELECT 1 FROM playza_wallet_external_claims r WHERE lower(r.original_payment_reference)=lower(NEW.refund_reference))
 OR EXISTS(SELECT 1 FROM playza_manual_match_payments r WHERE lower(r.payment_reference)=lower(NEW.refund_reference))
 OR EXISTS(SELECT 1 FROM playza_native_training_payments r WHERE lower(r.payment_reference)=lower(NEW.refund_reference))
 OR EXISTS(SELECT 1 FROM playza_native_shop_payments r WHERE lower(r.payment_reference)=lower(NEW.refund_reference))
 OR EXISTS(SELECT 1 FROM court_owner_payouts r WHERE lower(r.payment_reference)=lower(NEW.refund_reference)); END;
CREATE TRIGGER IF NOT EXISTS native_academy_reference_match_guard BEFORE UPDATE ON playza_manual_match_payments WHEN NEW.status='approved'
BEGIN SELECT RAISE(ABORT,'PAYMENT_REFERENCE_ALREADY_USED') WHERE EXISTS(SELECT 1 FROM playza_native_academy_adjustments a WHERE lower(a.refund_reference)=lower(NEW.payment_reference)); END;
CREATE TRIGGER IF NOT EXISTS native_academy_reference_training_guard BEFORE UPDATE ON playza_native_training_payments WHEN NEW.status='approved'
BEGIN SELECT RAISE(ABORT,'PAYMENT_REFERENCE_ALREADY_USED') WHERE EXISTS(SELECT 1 FROM playza_native_academy_adjustments a WHERE lower(a.refund_reference)=lower(NEW.payment_reference)); END;
CREATE TRIGGER IF NOT EXISTS native_academy_reference_shop_guard BEFORE UPDATE ON playza_native_shop_payments WHEN NEW.status='approved'
BEGIN SELECT RAISE(ABORT,'PAYMENT_REFERENCE_ALREADY_USED') WHERE EXISTS(SELECT 1 FROM playza_native_academy_adjustments a WHERE lower(a.refund_reference)=lower(NEW.payment_reference)); END;
CREATE TRIGGER IF NOT EXISTS native_academy_reference_payout_guard BEFORE UPDATE ON court_owner_payouts WHEN NEW.paid_at IS NOT NULL
BEGIN SELECT RAISE(ABORT,'PAYMENT_REFERENCE_ALREADY_USED') WHERE EXISTS(SELECT 1 FROM playza_native_academy_adjustments a WHERE lower(a.refund_reference)=lower(NEW.payment_reference)); END;
CREATE TRIGGER IF NOT EXISTS native_academy_reference_refund_guard BEFORE INSERT ON playza_wallet_refunds
BEGIN SELECT RAISE(ABORT,'PAYMENT_REFERENCE_ALREADY_USED') WHERE EXISTS(SELECT 1 FROM playza_native_academy_adjustments a WHERE lower(a.refund_reference)=lower(NEW.transfer_reference) OR lower(a.refund_reference)=lower(NEW.original_payment_reference)); END;

CREATE TRIGGER IF NOT EXISTS native_academy_reference_claim_guard BEFORE INSERT ON playza_wallet_external_claims
BEGIN SELECT RAISE(ABORT,'PAYMENT_REFERENCE_ALREADY_USED') WHERE EXISTS(SELECT 1 FROM playza_native_academy_adjustments a WHERE lower(a.refund_reference)=lower(NEW.original_payment_reference)); END;
