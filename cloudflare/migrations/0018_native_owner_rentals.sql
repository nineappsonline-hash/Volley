CREATE UNIQUE INDEX IF NOT EXISTS native_owner_payout_game_id ON court_owner_payouts(game_id);
CREATE TABLE IF NOT EXISTS playza_native_rental_requests(user_id TEXT NOT NULL,request_id TEXT NOT NULL,rental_id TEXT NOT NULL,input_hash TEXT NOT NULL,PRIMARY KEY(user_id,request_id));
CREATE UNIQUE INDEX IF NOT EXISTS native_owner_payout_reference ON court_owner_payouts(lower(payment_reference)) WHERE payment_reference IS NOT NULL;
CREATE TRIGGER IF NOT EXISTS native_paid_rental_delete_guard BEFORE DELETE ON venue_rentals WHEN OLD.is_paid=1
BEGIN SELECT RAISE(ABORT,'PAID_RENTAL_RECONCILIATION_REQUIRED'); END;
CREATE TRIGGER IF NOT EXISTS native_paid_rental_update_guard BEFORE UPDATE ON venue_rentals WHEN OLD.is_paid=1
BEGIN SELECT RAISE(ABORT,'PAID_RENTAL_IMMUTABLE') WHERE NEW.is_paid IS NOT OLD.is_paid OR NEW.venue_id IS NOT OLD.venue_id OR NEW.academy_id IS NOT OLD.academy_id OR NEW.price IS NOT OLD.price OR NEW.hours IS NOT OLD.hours OR NEW.rental_date IS NOT OLD.rental_date OR NEW.start_time IS NOT OLD.start_time OR NEW.court_number IS NOT OLD.court_number OR NEW.payment_method IS NOT OLD.payment_method; END;
CREATE TRIGGER IF NOT EXISTS native_owner_paid_payout_delete BEFORE DELETE ON court_owner_payouts WHEN OLD.paid_at IS NOT NULL
BEGIN SELECT RAISE(ABORT,'PAYOUT_IMMUTABLE'); END;
CREATE TRIGGER IF NOT EXISTS native_owner_paid_payout_update BEFORE UPDATE ON court_owner_payouts WHEN OLD.paid_at IS NOT NULL
BEGIN SELECT RAISE(ABORT,'PAYOUT_IMMUTABLE'); END;
CREATE TRIGGER IF NOT EXISTS native_owner_payout_reference_guard BEFORE UPDATE ON court_owner_payouts WHEN NEW.paid_at IS NOT NULL
BEGIN
 SELECT RAISE(ABORT,'PAYMENT_REFERENCE_ALREADY_USED') WHERE NEW.payment_reference IS NULL OR EXISTS(SELECT 1 FROM playza_wallet_refunds r WHERE lower(r.transfer_reference)=lower(NEW.payment_reference) OR lower(r.original_payment_reference)=lower(NEW.payment_reference))
 OR EXISTS(SELECT 1 FROM playza_manual_match_payments m WHERE lower(m.payment_reference)=lower(NEW.payment_reference))
 OR EXISTS(SELECT 1 FROM playza_native_training_payments m WHERE lower(m.payment_reference)=lower(NEW.payment_reference))
 OR EXISTS(SELECT 1 FROM playza_native_shop_payments m WHERE lower(m.payment_reference)=lower(NEW.payment_reference));
END;
CREATE TRIGGER IF NOT EXISTS native_owner_reference_match_guard BEFORE UPDATE ON playza_manual_match_payments WHEN NEW.status='approved'
BEGIN SELECT RAISE(ABORT,'PAYMENT_REFERENCE_ALREADY_USED') WHERE EXISTS(SELECT 1 FROM court_owner_payouts p WHERE lower(p.payment_reference)=lower(NEW.payment_reference)); END;
CREATE TRIGGER IF NOT EXISTS native_owner_reference_training_guard BEFORE UPDATE ON playza_native_training_payments WHEN NEW.status='approved'
BEGIN SELECT RAISE(ABORT,'PAYMENT_REFERENCE_ALREADY_USED') WHERE EXISTS(SELECT 1 FROM court_owner_payouts p WHERE lower(p.payment_reference)=lower(NEW.payment_reference)); END;
CREATE TRIGGER IF NOT EXISTS native_owner_reference_shop_guard BEFORE UPDATE ON playza_native_shop_payments WHEN NEW.status='approved'
BEGIN SELECT RAISE(ABORT,'PAYMENT_REFERENCE_ALREADY_USED') WHERE EXISTS(SELECT 1 FROM court_owner_payouts p WHERE lower(p.payment_reference)=lower(NEW.payment_reference)); END;
CREATE TRIGGER IF NOT EXISTS native_owner_reference_refund_guard BEFORE INSERT ON playza_wallet_refunds
BEGIN SELECT RAISE(ABORT,'PAYMENT_REFERENCE_ALREADY_USED') WHERE EXISTS(SELECT 1 FROM court_owner_payouts p WHERE lower(p.payment_reference)=lower(NEW.transfer_reference) OR lower(p.payment_reference)=lower(NEW.original_payment_reference)); END;
CREATE TRIGGER IF NOT EXISTS native_owner_reference_claim_guard BEFORE INSERT ON playza_wallet_external_claims
BEGIN SELECT RAISE(ABORT,'PAYMENT_REFERENCE_ALREADY_USED') WHERE EXISTS(SELECT 1 FROM court_owner_payouts p WHERE lower(p.payment_reference)=lower(NEW.original_payment_reference)); END;
