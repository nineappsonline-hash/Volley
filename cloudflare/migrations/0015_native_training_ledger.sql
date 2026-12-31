-- The source workspace already uses one immutable payment ledger per booking.
CREATE UNIQUE INDEX IF NOT EXISTS native_academy_payment_once ON academy_member_ledger(booking_id) WHERE kind='payment' AND booking_id IS NOT NULL;
CREATE TRIGGER IF NOT EXISTS native_training_ledger_no_delete BEFORE DELETE ON academy_member_ledger WHEN OLD.kind='payment' AND OLD.booking_id IS NOT NULL
BEGIN SELECT RAISE(ABORT,'TRAINING_LEDGER_IMMUTABLE'); END;
CREATE TRIGGER IF NOT EXISTS native_training_ledger_no_update BEFORE UPDATE ON academy_member_ledger WHEN OLD.kind='payment' AND OLD.booking_id IS NOT NULL
BEGIN SELECT RAISE(ABORT,'TRAINING_LEDGER_IMMUTABLE'); END;
-- Create ledger entries only for newly approved verified native payments or
-- free native reservations. Existing legacy financial records stay unchanged.
CREATE TRIGGER IF NOT EXISTS native_training_payment_ledger AFTER UPDATE OF status ON academy_training_bookings
WHEN NEW.status='approved' AND OLD.status<>'approved'
BEGIN
 INSERT INTO academy_member_ledger(id,academy_id,member_id,booking_id,branch_id,kind,amount,sessions,reason,actor_id,created_at)
 SELECT lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-4'||substr(lower(hex(randomblob(2))),2)||'-a'||substr(lower(hex(randomblob(2))),2)||'-'||lower(hex(randomblob(6))),p.academy_id,NEW.member_id,NEW.id,p.branch_id,'payment',NEW.amount,0,'Verified training booking',NEW.reviewed_by,NEW.reviewed_at
 FROM academy_training_programs p JOIN playza_native_training_payments a ON a.booking_id=NEW.id AND a.status='approved' AND a.user_id=NEW.member_id AND a.receipt_key=NEW.receipt_path AND a.amount_piastres=round(NEW.amount*100)
 WHERE p.id=NEW.program_id AND NOT EXISTS(SELECT 1 FROM academy_member_ledger l WHERE l.booking_id=NEW.id AND l.kind='payment');
END;
CREATE TRIGGER IF NOT EXISTS native_training_free_ledger AFTER INSERT ON academy_training_bookings
WHEN NEW.status='approved' AND NEW.amount=0
BEGIN
 INSERT INTO academy_member_ledger(id,academy_id,member_id,booking_id,branch_id,kind,amount,sessions,reason,actor_id,created_at)
 SELECT lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-4'||substr(lower(hex(randomblob(2))),2)||'-a'||substr(lower(hex(randomblob(2))),2)||'-'||lower(hex(randomblob(6))),p.academy_id,NEW.member_id,NEW.id,p.branch_id,'payment',0,0,'Verified training booking',NEW.member_id,NEW.created_at
 FROM academy_training_programs p WHERE p.id=NEW.program_id AND NOT EXISTS(SELECT 1 FROM academy_member_ledger l WHERE l.booking_id=NEW.id AND l.kind='payment');
END;
