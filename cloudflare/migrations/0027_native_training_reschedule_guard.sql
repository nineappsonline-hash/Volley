-- Keep paid booking details immutable except for the exact canonical list of current reserved sessions.
DROP TRIGGER IF EXISTS native_training_paid_update;
CREATE TRIGGER native_training_paid_update BEFORE UPDATE ON academy_training_bookings
WHEN OLD.status IN ('submitted','approved') AND (coalesce(OLD.amount,0)>0 OR OLD.receipt_path IS NOT NULL)
BEGIN
 SELECT RAISE(ABORT,'TRAINING_PAYMENT_IMMUTABLE') WHERE NEW.id IS NOT OLD.id OR NEW.member_id IS NOT OLD.member_id OR NEW.program_id IS NOT OLD.program_id OR NEW.amount IS NOT OLD.amount OR NEW.kind IS NOT OLD.kind OR NEW.receipt_path IS NOT OLD.receipt_path OR NEW.pay_method IS NOT OLD.pay_method OR (NEW.details IS NOT OLD.details AND NOT (
   OLD.status='approved' AND NEW.status='approved' AND json_valid(OLD.details)
   AND NEW.details=json_set(OLD.details,'$.sessions',json((SELECT json_group_array(json_object('session_date',session_date,'starts_at',starts_at,'ends_at',ends_at)) FROM (SELECT session_date,starts_at,ends_at FROM academy_training_booking_sessions WHERE booking_id=OLD.id ORDER BY session_date,starts_at))))
 )) OR NEW.registered_on IS NOT OLD.registered_on OR NEW.expires_on IS NOT OLD.expires_on OR NEW.hold_until IS NOT OLD.hold_until
 OR (NEW.status IS NOT OLD.status AND NOT(OLD.status='submitted' AND NEW.status IN('approved','rejected') AND EXISTS(SELECT 1 FROM playza_native_training_payments p WHERE p.booking_id=OLD.id AND p.user_id=OLD.member_id AND p.receipt_key=OLD.receipt_path AND p.status=NEW.status))
 AND NOT(OLD.status='approved' AND NEW.status='cancelled' AND EXISTS(SELECT 1 FROM academy_member_ledger l JOIN playza_native_academy_adjustments a ON a.ledger_id=l.id AND a.request_id=l.request_id JOIN academy_training_programs p ON p.id=OLD.program_id WHERE l.booking_id=OLD.id AND l.member_id=OLD.member_id AND l.academy_id=p.academy_id AND l.kind='cancel')));
END;
