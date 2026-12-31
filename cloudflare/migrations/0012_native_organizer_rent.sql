-- Native organizer and rent audit, staging only.
CREATE TABLE IF NOT EXISTS playza_native_game_creation_requests(
 user_id TEXT NOT NULL, request_id TEXT NOT NULL, game_id TEXT NOT NULL UNIQUE,
 input_hash TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(user_id,request_id)
);
CREATE TRIGGER IF NOT EXISTS native_receipt_cross_claim_guard BEFORE INSERT ON playza_runtime_receipt_claims
WHEN EXISTS(SELECT 1 FROM playza_runtime_receipt_hashes h JOIN playza_runtime_receipt_hashes h2 ON h.sha256=h2.sha256 JOIN playza_runtime_receipt_claims c ON c.object_key=h2.object_key WHERE h.object_key=NEW.object_key AND (c.participant_id<>NEW.participant_id OR c.user_id<>NEW.user_id))
BEGIN SELECT RAISE(ABORT,'DUPLICATE_RECEIPT_DIGEST'); END;
CREATE TRIGGER IF NOT EXISTS native_receipt_existing_reference_guard BEFORE INSERT ON playza_runtime_receipt_claims
BEGIN
 SELECT RAISE(ABORT,'DUPLICATE_RECEIPT_DIGEST') WHERE EXISTS(
 SELECT 1 FROM playza_runtime_receipt_hashes h JOIN playza_runtime_receipt_hashes h2 ON h.sha256=h2.sha256
 JOIN friendly_game_participants p ON (p.pay_receipt_url=h2.object_key OR 'game-fee-receipts/'||p.pay_receipt_url=h2.object_key OR p.pay_receipt_url='game-fee-receipts/'||h2.object_key)
 WHERE h.object_key=NEW.object_key AND coalesce(p.sponsor_participant_id,p.id)<>NEW.participant_id)
 OR EXISTS(SELECT 1 FROM playza_runtime_receipt_hashes h JOIN playza_runtime_receipt_hashes h2 ON h.sha256=h2.sha256
 JOIN friendly_game_rent_payments p ON (p.pay_receipt_url=h2.object_key OR 'game-fee-receipts/'||p.pay_receipt_url=h2.object_key OR p.pay_receipt_url='game-fee-receipts/'||h2.object_key)
 WHERE h.object_key=NEW.object_key AND p.id<>NEW.participant_id)
 OR EXISTS(SELECT 1 FROM game_waitlist_refund_records r WHERE r.receipt_url=NEW.object_key OR 'game-fee-receipts/'||r.receipt_url=NEW.object_key OR r.receipt_url='game-fee-receipts/'||NEW.object_key);
END;
CREATE TRIGGER IF NOT EXISTS native_payment_claim_guard BEFORE INSERT ON playza_manual_match_payments
BEGIN
 SELECT RAISE(ABORT,'RECEIPT_CLAIM_REQUIRED') WHERE NEW.receipt_sha256 IS NULL OR NOT EXISTS(SELECT 1 FROM playza_runtime_receipt_claims c JOIN playza_runtime_receipt_hashes h ON h.object_key=c.object_key AND h.owner_id=c.user_id WHERE c.object_key=NEW.receipt_key AND c.user_id=NEW.user_id AND c.participant_id=NEW.participant_id AND h.sha256=NEW.receipt_sha256);
 SELECT RAISE(ABORT,'DUPLICATE_RECEIPT_DIGEST') WHERE EXISTS(SELECT 1 FROM playza_runtime_receipt_hashes h JOIN playza_runtime_receipt_claims c ON c.object_key=h.object_key WHERE h.sha256=NEW.receipt_sha256 AND c.participant_id<>NEW.participant_id);
END;
CREATE TRIGGER IF NOT EXISTS native_rent_no_delete BEFORE DELETE ON friendly_game_rent_payments
WHEN OLD.pay_receipt_url IS NOT NULL OR OLD.pay_status IN('approved','pending')
BEGIN SELECT RAISE(ABORT,'RENT_PAYMENT_IMMUTABLE'); END;
CREATE TRIGGER IF NOT EXISTS native_rent_update_guard BEFORE UPDATE ON friendly_game_rent_payments
WHEN OLD.pay_receipt_url IS NOT NULL OR OLD.pay_status IN('approved','pending')
BEGIN
 SELECT RAISE(ABORT,'RENT_PAYMENT_IMMUTABLE') WHERE NEW.id IS NOT OLD.id OR NEW.game_id IS NOT OLD.game_id OR NEW.member_id IS NOT OLD.member_id OR NEW.amount IS NOT OLD.amount OR NEW.pay_method IS NOT OLD.pay_method OR NEW.pay_receipt_url IS NOT OLD.pay_receipt_url OR NEW.created_at IS NOT OLD.created_at
 OR (NEW.pay_status IS NOT OLD.pay_status AND NOT(OLD.pay_status='pending' AND NEW.pay_status IN('approved','rejected') AND EXISTS(SELECT 1 FROM playza_manual_match_payments m WHERE m.participant_id=OLD.id AND m.game_id=OLD.game_id AND m.user_id=OLD.member_id AND m.status=NEW.pay_status AND m.receipt_key=OLD.pay_receipt_url AND m.method=OLD.pay_method)));
END;
-- Once owner payout is owed or recorded, separate owner reconciliation is
-- required before refunding a share: avoid silently underfunding the venue.
CREATE TRIGGER IF NOT EXISTS native_refund_owner_payout_guard BEFORE INSERT ON playza_wallet_refunds
WHEN EXISTS(SELECT 1 FROM court_owner_payouts p WHERE p.game_id=NEW.game_id)
BEGIN SELECT RAISE(ABORT,'OWNER_PAYOUT_RECONCILIATION_REQUIRED'); END;
CREATE TRIGGER IF NOT EXISTS native_claim_owner_payout_guard BEFORE INSERT ON playza_wallet_external_claims
WHEN EXISTS(SELECT 1 FROM court_owner_payouts p WHERE p.game_id=NEW.game_id)
BEGIN SELECT RAISE(ABORT,'OWNER_PAYOUT_RECONCILIATION_REQUIRED'); END;
DROP TRIGGER IF EXISTS native_game_cancel_payment_guard;
CREATE TRIGGER IF NOT EXISTS native_game_cancel_payment_guard BEFORE UPDATE OF status ON friendly_games
WHEN NEW.status='cancelled' AND OLD.status<>'cancelled'
BEGIN
 SELECT RAISE(ABORT,'GAME_HAS_UNRESOLVED_PAYMENTS') WHERE EXISTS(SELECT 1 FROM court_owner_payouts p WHERE p.game_id=OLD.id) OR EXISTS(
 SELECT 1 FROM friendly_game_participants p WHERE p.game_id=OLD.id AND
 (p.pay_method IN('instapay','e_wallet','wallet','kashier') OR p.pay_receipt_url IS NOT NULL OR (p.pay_status='approved' AND coalesce(p.share_amount,0)>0)))
 OR EXISTS(SELECT 1 FROM playza_manual_match_payments m WHERE m.game_id=OLD.id AND m.status IN('pending','approved') AND NOT EXISTS(SELECT 1 FROM playza_wallet_refunds r WHERE r.participant_id=m.participant_id))
 OR EXISTS(SELECT 1 FROM friendly_game_rent_payments rent WHERE rent.game_id=OLD.id AND
 (rent.pay_status IN('pending','approved') OR (rent.pay_receipt_url IS NOT NULL AND NOT EXISTS(SELECT 1 FROM playza_manual_match_payments a WHERE a.participant_id=rent.id AND a.game_id=rent.game_id AND a.status='rejected' AND a.receipt_key=rent.pay_receipt_url))))
 OR EXISTS(SELECT 1 FROM playza_wallet_external_claims c WHERE c.game_id=OLD.id AND NOT EXISTS(SELECT 1 FROM playza_wallet_refunds r WHERE r.participant_id=c.participant_id))
 OR EXISTS(SELECT 1 FROM kashier_orders o WHERE o.mode='live' AND o.status IN('pending','processing','paid','review_required') AND (json_extract(CASE WHEN json_valid(o.details) THEN o.details ELSE '{}' END,'$.game_id')=OLD.id OR o.target_id=OLD.id));
END;

CREATE TRIGGER IF NOT EXISTS native_owner_payout_game AFTER UPDATE ON friendly_games
BEGIN
 INSERT INTO court_owner_payouts(id,game_id,venue_id,owner_id,rental_amount,due_date,created_at)
 SELECT lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-4'||substr(lower(hex(randomblob(2))),2)||'-a'||substr(lower(hex(randomblob(2))),2)||'-'||lower(hex(randomblob(6))),g.id,g.playground_id,v.owner_profile_id,g.owner_rental_total,g.game_date,strftime('%Y-%m-%dT%H:%M:%fZ','now')
 FROM friendly_games g JOIN venues v ON v.id=g.playground_id JOIN playza_native_game_creation_requests req ON req.game_id=g.id
 WHERE g.id=NEW.id AND g.status<>'cancelled' AND g.creation_payment_approved=1 AND g.booking_total>0 AND g.owner_rental_total>0 AND v.owner_profile_id IS NOT NULL
 AND NOT EXISTS(SELECT 1 FROM playza_wallet_external_claims c WHERE c.game_id=g.id AND NOT EXISTS(SELECT 1 FROM playza_wallet_refunds r WHERE r.participant_id=c.participant_id))
 AND coalesce((SELECT sum(min(max(coalesce(p.share_amount,0),0),CASE WHEN g.host_pays=1 THEN g.host_total ELSE g.share_price END)) FROM friendly_game_participants p WHERE p.game_id=g.id AND p.pay_status='approved' AND p.is_waitlisted=0 AND (g.host_pays=0 OR p.role='organizer')),0)+coalesce((SELECT sum(r.amount) FROM friendly_game_rent_payments r WHERE r.game_id=g.id AND r.pay_status='approved'),0)>=g.booking_total
 ON CONFLICT(game_id) DO NOTHING;
END;

CREATE TRIGGER IF NOT EXISTS native_owner_payout_share_insert AFTER INSERT ON friendly_game_participants
BEGIN
 INSERT INTO court_owner_payouts(id,game_id,venue_id,owner_id,rental_amount,due_date,created_at)
 SELECT lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-4'||substr(lower(hex(randomblob(2))),2)||'-a'||substr(lower(hex(randomblob(2))),2)||'-'||lower(hex(randomblob(6))),g.id,g.playground_id,v.owner_profile_id,g.owner_rental_total,g.game_date,strftime('%Y-%m-%dT%H:%M:%fZ','now')
 FROM friendly_games g JOIN venues v ON v.id=g.playground_id JOIN playza_native_game_creation_requests req ON req.game_id=g.id
 WHERE g.id=NEW.game_id AND g.status<>'cancelled' AND g.creation_payment_approved=1 AND g.booking_total>0 AND g.owner_rental_total>0 AND v.owner_profile_id IS NOT NULL
 AND NOT EXISTS(SELECT 1 FROM playza_wallet_external_claims c WHERE c.game_id=g.id AND NOT EXISTS(SELECT 1 FROM playza_wallet_refunds r WHERE r.participant_id=c.participant_id))
 AND coalesce((SELECT sum(min(max(coalesce(p.share_amount,0),0),CASE WHEN g.host_pays=1 THEN g.host_total ELSE g.share_price END)) FROM friendly_game_participants p WHERE p.game_id=g.id AND p.pay_status='approved' AND p.is_waitlisted=0 AND (g.host_pays=0 OR p.role='organizer')),0)+coalesce((SELECT sum(r.amount) FROM friendly_game_rent_payments r WHERE r.game_id=g.id AND r.pay_status='approved'),0)>=g.booking_total
 ON CONFLICT(game_id) DO NOTHING;
END;

CREATE TRIGGER IF NOT EXISTS native_owner_payout_share_update AFTER UPDATE ON friendly_game_participants
BEGIN
 INSERT INTO court_owner_payouts(id,game_id,venue_id,owner_id,rental_amount,due_date,created_at)
 SELECT lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-4'||substr(lower(hex(randomblob(2))),2)||'-a'||substr(lower(hex(randomblob(2))),2)||'-'||lower(hex(randomblob(6))),g.id,g.playground_id,v.owner_profile_id,g.owner_rental_total,g.game_date,strftime('%Y-%m-%dT%H:%M:%fZ','now')
 FROM friendly_games g JOIN venues v ON v.id=g.playground_id JOIN playza_native_game_creation_requests req ON req.game_id=g.id
 WHERE g.id=NEW.game_id AND g.status<>'cancelled' AND g.creation_payment_approved=1 AND g.booking_total>0 AND g.owner_rental_total>0 AND v.owner_profile_id IS NOT NULL
 AND NOT EXISTS(SELECT 1 FROM playza_wallet_external_claims c WHERE c.game_id=g.id AND NOT EXISTS(SELECT 1 FROM playza_wallet_refunds r WHERE r.participant_id=c.participant_id))
 AND coalesce((SELECT sum(min(max(coalesce(p.share_amount,0),0),CASE WHEN g.host_pays=1 THEN g.host_total ELSE g.share_price END)) FROM friendly_game_participants p WHERE p.game_id=g.id AND p.pay_status='approved' AND p.is_waitlisted=0 AND (g.host_pays=0 OR p.role='organizer')),0)+coalesce((SELECT sum(r.amount) FROM friendly_game_rent_payments r WHERE r.game_id=g.id AND r.pay_status='approved'),0)>=g.booking_total
 ON CONFLICT(game_id) DO NOTHING;
END;

CREATE TRIGGER IF NOT EXISTS native_owner_payout_rent_update AFTER UPDATE ON friendly_game_rent_payments
BEGIN
 INSERT INTO court_owner_payouts(id,game_id,venue_id,owner_id,rental_amount,due_date,created_at)
 SELECT lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-4'||substr(lower(hex(randomblob(2))),2)||'-a'||substr(lower(hex(randomblob(2))),2)||'-'||lower(hex(randomblob(6))),g.id,g.playground_id,v.owner_profile_id,g.owner_rental_total,g.game_date,strftime('%Y-%m-%dT%H:%M:%fZ','now')
 FROM friendly_games g JOIN venues v ON v.id=g.playground_id JOIN playza_native_game_creation_requests req ON req.game_id=g.id
 WHERE g.id=NEW.game_id AND g.status<>'cancelled' AND g.creation_payment_approved=1 AND g.booking_total>0 AND g.owner_rental_total>0 AND v.owner_profile_id IS NOT NULL
 AND NOT EXISTS(SELECT 1 FROM playza_wallet_external_claims c WHERE c.game_id=g.id AND NOT EXISTS(SELECT 1 FROM playza_wallet_refunds r WHERE r.participant_id=c.participant_id))
 AND coalesce((SELECT sum(min(max(coalesce(p.share_amount,0),0),CASE WHEN g.host_pays=1 THEN g.host_total ELSE g.share_price END)) FROM friendly_game_participants p WHERE p.game_id=g.id AND p.pay_status='approved' AND p.is_waitlisted=0 AND (g.host_pays=0 OR p.role='organizer')),0)+coalesce((SELECT sum(r.amount) FROM friendly_game_rent_payments r WHERE r.game_id=g.id AND r.pay_status='approved'),0)>=g.booking_total
 ON CONFLICT(game_id) DO NOTHING;
END;
