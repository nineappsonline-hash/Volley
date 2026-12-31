CREATE UNIQUE INDEX IF NOT EXISTS native_shop_guest_request ON shop_orders(guest_hash,request_id) WHERE guest_hash IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS native_shop_receipt_unique ON shop_orders(receipt_url) WHERE receipt_url IS NOT NULL;
CREATE TABLE IF NOT EXISTS playza_native_shop_requests(identity_key TEXT NOT NULL,request_id TEXT NOT NULL,order_id TEXT NOT NULL UNIQUE,input_hash TEXT NOT NULL,PRIMARY KEY(identity_key,request_id));
CREATE TABLE IF NOT EXISTS playza_native_shop_payments(
 order_id TEXT PRIMARY KEY NOT NULL, owner_key TEXT NOT NULL, method TEXT NOT NULL CHECK(method IN('instapay','e_wallet')),
 receipt_key TEXT NOT NULL UNIQUE,receipt_sha256 TEXT NOT NULL CHECK(length(receipt_sha256)=64),
 amount_piastres INTEGER NOT NULL CHECK(typeof(amount_piastres)='integer' AND amount_piastres>0 AND amount_piastres<=1000000000),
 status TEXT NOT NULL CHECK(status IN('pending','approved','rejected')), created_at TEXT NOT NULL, reviewed_at TEXT, reviewer_id TEXT,payment_reference TEXT,review_reason TEXT,
 CHECK((status='pending' AND reviewed_at IS NULL AND reviewer_id IS NULL AND payment_reference IS NULL)
 OR (status='approved' AND reviewed_at IS NOT NULL AND reviewer_id IS NOT NULL AND length(trim(payment_reference))>0)
 OR (status='rejected' AND reviewed_at IS NOT NULL AND reviewer_id IS NOT NULL AND payment_reference IS NULL AND length(trim(review_reason))>0))
);
CREATE UNIQUE INDEX IF NOT EXISTS native_shop_ref ON playza_native_shop_payments(lower(payment_reference)) WHERE payment_reference IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS native_shop_digest ON playza_native_shop_payments(receipt_sha256) WHERE status<>'rejected';
CREATE TRIGGER IF NOT EXISTS native_shop_payment_delete BEFORE DELETE ON playza_native_shop_payments BEGIN SELECT RAISE(ABORT,'SHOP_PAYMENT_IMMUTABLE'); END;
CREATE TRIGGER IF NOT EXISTS native_shop_payment_review BEFORE UPDATE ON playza_native_shop_payments
BEGIN
 SELECT RAISE(ABORT,'SHOP_PAYMENT_IMMUTABLE') WHERE OLD.status<>'pending' OR NEW.status NOT IN('approved','rejected') OR NEW.order_id IS NOT OLD.order_id OR NEW.owner_key IS NOT OLD.owner_key OR NEW.method IS NOT OLD.method OR NEW.receipt_key IS NOT OLD.receipt_key OR NEW.receipt_sha256 IS NOT OLD.receipt_sha256 OR NEW.amount_piastres IS NOT OLD.amount_piastres OR NEW.created_at IS NOT OLD.created_at;
 SELECT RAISE(ABORT,'PAYMENT_REFERENCE_ALREADY_USED') WHERE NEW.status='approved' AND (
 EXISTS(SELECT 1 FROM playza_manual_match_payments m WHERE lower(m.payment_reference)=lower(NEW.payment_reference))
 OR EXISTS(SELECT 1 FROM playza_native_training_payments m WHERE lower(m.payment_reference)=lower(NEW.payment_reference))
 OR EXISTS(SELECT 1 FROM playza_wallet_refunds r WHERE lower(r.original_payment_reference)=lower(NEW.payment_reference) OR lower(r.transfer_reference)=lower(NEW.payment_reference))
 OR EXISTS(SELECT 1 FROM playza_wallet_external_claims r WHERE lower(r.original_payment_reference)=lower(NEW.payment_reference)));
END;
CREATE TRIGGER IF NOT EXISTS native_shop_reference_match_guard BEFORE UPDATE ON playza_manual_match_payments WHEN NEW.status='approved'
BEGIN SELECT RAISE(ABORT,'PAYMENT_REFERENCE_ALREADY_USED') WHERE EXISTS(SELECT 1 FROM playza_native_shop_payments p WHERE lower(p.payment_reference)=lower(NEW.payment_reference)); END;
CREATE TRIGGER IF NOT EXISTS native_shop_reference_training_guard BEFORE UPDATE ON playza_native_training_payments WHEN NEW.status='approved'
BEGIN SELECT RAISE(ABORT,'PAYMENT_REFERENCE_ALREADY_USED') WHERE EXISTS(SELECT 1 FROM playza_native_shop_payments p WHERE lower(p.payment_reference)=lower(NEW.payment_reference)); END;
CREATE TRIGGER IF NOT EXISTS native_shop_reference_refund_guard BEFORE INSERT ON playza_wallet_refunds
BEGIN SELECT RAISE(ABORT,'PAYMENT_REFERENCE_ALREADY_USED') WHERE EXISTS(SELECT 1 FROM playza_native_shop_payments p WHERE lower(p.payment_reference)=lower(NEW.original_payment_reference) OR lower(p.payment_reference)=lower(NEW.transfer_reference)); END;
CREATE TRIGGER IF NOT EXISTS native_shop_reference_claim_guard BEFORE INSERT ON playza_wallet_external_claims
BEGIN SELECT RAISE(ABORT,'PAYMENT_REFERENCE_ALREADY_USED') WHERE EXISTS(SELECT 1 FROM playza_native_shop_payments p WHERE lower(p.payment_reference)=lower(NEW.original_payment_reference)); END;
-- Existing order snapshots and paid liabilities survive changes. Only valid
-- transitions may release stock; no automatic release for ambiguous card flows.
CREATE TRIGGER IF NOT EXISTS native_shop_order_no_delete BEFORE DELETE ON shop_orders BEGIN SELECT RAISE(ABORT,'SHOP_ORDER_IMMUTABLE'); END;
CREATE TRIGGER IF NOT EXISTS native_shop_order_guard BEFORE UPDATE ON shop_orders
BEGIN
 SELECT RAISE(ABORT,'SHOP_ORDER_IMMUTABLE') WHERE NEW.id IS NOT OLD.id OR NEW.member_id IS NOT OLD.member_id OR NEW.guest_hash IS NOT OLD.guest_hash OR NEW.variant_id IS NOT OLD.variant_id OR NEW.quantity IS NOT OLD.quantity OR NEW.unit_price IS NOT OLD.unit_price OR NEW.delivery_fee IS NOT OLD.delivery_fee OR NEW.total IS NOT OLD.total OR NEW.fulfillment IS NOT OLD.fulfillment OR NEW.customer_name IS NOT OLD.customer_name OR NEW.phone IS NOT OLD.phone OR NEW.address IS NOT OLD.address OR NEW.request_id IS NOT OLD.request_id OR NEW.hold_until IS NOT OLD.hold_until OR NEW.product_image IS NOT OLD.product_image;
 SELECT RAISE(ABORT,'SHOP_ORDER_TRANSITION') WHERE NEW.status IS NOT OLD.status AND NOT(
 (OLD.status='awaiting_payment' AND NEW.status='expired' AND OLD.receipt_url IS NULL AND coalesce(OLD.pay_method,'')<>'kashier' AND NOT EXISTS(SELECT 1 FROM kashier_orders c WHERE c.kind='shop' AND c.target_id=OLD.id AND c.mode='live' AND c.status IN('pending','processing','paid','review_required')))
 OR (OLD.status='awaiting_payment' AND NEW.status='pending_review' AND EXISTS(SELECT 1 FROM playza_native_shop_payments p WHERE p.order_id=OLD.id AND p.receipt_key=NEW.receipt_url AND p.method=NEW.pay_method AND p.status='pending'))
 OR (OLD.status='pending_review' AND NEW.status IN('paid','rejected') AND NEW.receipt_url IS OLD.receipt_url AND NEW.pay_method IS OLD.pay_method AND EXISTS(SELECT 1 FROM playza_native_shop_payments p WHERE p.order_id=OLD.id AND p.receipt_key=OLD.receipt_url AND p.status=CASE WHEN NEW.status='paid' THEN 'approved' ELSE 'rejected' END))
 OR (OLD.status='paid' AND NEW.status='fulfilled' AND NEW.receipt_url IS OLD.receipt_url AND NEW.pay_method IS OLD.pay_method)
 );
 SELECT RAISE(ABORT,'SHOP_ORDER_PROOF_IMMUTABLE') WHERE (NEW.receipt_url IS NOT OLD.receipt_url OR NEW.pay_method IS NOT OLD.pay_method) AND NOT(OLD.status='awaiting_payment' AND NEW.status='pending_review' AND EXISTS(SELECT 1 FROM playza_native_shop_payments p WHERE p.order_id=OLD.id AND p.receipt_key=NEW.receipt_url AND p.method=NEW.pay_method AND p.status='pending'));
END;
CREATE TRIGGER IF NOT EXISTS native_shop_release AFTER UPDATE OF status ON shop_orders
WHEN (OLD.status='awaiting_payment' AND NEW.status='expired') OR (OLD.status='pending_review' AND NEW.status='rejected')
BEGIN UPDATE shop_variants SET stock=stock+OLD.quantity WHERE id=OLD.variant_id; END;
CREATE TABLE IF NOT EXISTS playza_native_shop_media(
 id TEXT PRIMARY KEY NOT NULL,product_id TEXT NOT NULL,owner_id TEXT NOT NULL,object_key TEXT NOT NULL UNIQUE,
 content_type TEXT NOT NULL,byte_length INTEGER NOT NULL CHECK(byte_length BETWEEN 1 AND 8388608),
 sha256 TEXT NOT NULL CHECK(length(sha256)=64),created_at TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS native_deleted_product_guard BEFORE UPDATE ON shop_products WHEN OLD.deleted_at IS NOT NULL
BEGIN SELECT RAISE(ABORT,'SHOP_PRODUCT_DELETED'); END;
