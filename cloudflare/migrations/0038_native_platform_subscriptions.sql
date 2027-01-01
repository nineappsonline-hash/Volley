-- Platform software subscriptions, distinct from academy training membership balances.
-- Historical rows remain unchanged; only newly submitted native rows are reviewable.
CREATE TABLE IF NOT EXISTS playza_native_subscription_payments(
 subscription_id TEXT PRIMARY KEY NOT NULL, user_id TEXT NOT NULL, academy_id TEXT,
 scope_key TEXT NOT NULL, receipt_key TEXT UNIQUE NOT NULL, receipt_sha256 TEXT NOT NULL CHECK(length(receipt_sha256)=64),
 kind TEXT NOT NULL CHECK(kind IN('member','academy')), plan TEXT NOT NULL CHECK(plan IN('pro','plus','elite')),
 billing_cycle TEXT NOT NULL CHECK(billing_cycle IN('monthly','semi','yearly')),
 method TEXT NOT NULL CHECK(method IN('instapay','e_wallet')),
 amount_piastres INTEGER NOT NULL CHECK(typeof(amount_piastres)='integer' AND amount_piastres>0 AND amount_piastres<=1000000000),
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN('pending','approved','rejected')),
 created_at TEXT NOT NULL, reviewed_at TEXT, reviewer_id TEXT, payment_reference TEXT, review_reason TEXT,
 CHECK((kind='member' AND plan='pro' AND academy_id IS NULL AND scope_key='member:'||user_id)
 OR (kind='academy' AND plan IN('plus','elite') AND billing_cycle IN('monthly','yearly') AND academy_id IS NOT NULL AND scope_key='academy:'||academy_id)),
 CHECK((status='pending' AND reviewed_at IS NULL AND reviewer_id IS NULL AND payment_reference IS NULL AND review_reason IS NULL)
 OR (status='approved' AND reviewed_at IS NOT NULL AND reviewer_id IS NOT NULL AND length(trim(payment_reference))>0)
 OR (status='rejected' AND reviewed_at IS NOT NULL AND reviewer_id IS NOT NULL AND payment_reference IS NULL AND length(trim(review_reason))>0))
);
CREATE UNIQUE INDEX IF NOT EXISTS native_subscription_scope_pending ON playza_native_subscription_payments(scope_key) WHERE status='pending';
CREATE UNIQUE INDEX IF NOT EXISTS native_subscription_reference ON playza_native_subscription_payments(lower(payment_reference)) WHERE payment_reference IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS native_subscription_digest ON playza_native_subscription_payments(receipt_sha256);
CREATE INDEX IF NOT EXISTS native_subscription_user_status ON plan_subscriptions(user_id,receipt_status,created_at);
CREATE INDEX IF NOT EXISTS native_subscription_academy_status ON plan_subscriptions(academy_id,receipt_status,created_at);

CREATE TRIGGER IF NOT EXISTS native_subscription_claim_required BEFORE INSERT ON playza_native_subscription_payments
BEGIN
 SELECT RAISE(ABORT,'SUBSCRIPTION_RECEIPT_CLAIM_REQUIRED') WHERE NEW.status<>'pending' OR NOT EXISTS(
 SELECT 1 FROM playza_runtime_receipt_claims c JOIN playza_runtime_receipt_hashes h ON h.object_key=c.object_key AND h.owner_id=c.user_id
 WHERE c.object_key=NEW.receipt_key AND c.participant_id=NEW.subscription_id AND c.user_id=NEW.user_id AND h.sha256=NEW.receipt_sha256);
END;
CREATE TRIGGER IF NOT EXISTS native_subscription_legacy_receipt_digest_guard BEFORE INSERT ON playza_runtime_receipt_claims
BEGIN
 -- A source subscription image already known to the private verified archive
 -- cannot be reused for another payment domain, including a new subscription.
 SELECT RAISE(ABORT,'RECEIPT_ALREADY_CLAIMED') WHERE EXISTS(
 SELECT 1 FROM playza_runtime_receipt_hashes h
 JOIN _playza_migration_storage_objects o ON o.source_sha256=h.sha256 AND o.bucket_id='subscription-receipts' AND o.verified_at IS NOT NULL
 JOIN plan_subscriptions p ON p.receipt_url IN(o.object_name,'subscription-receipts/'||o.object_name) AND p.user_id=o.owner_id
 WHERE h.object_key=NEW.object_key AND p.id<>NEW.participant_id);
END;
CREATE TRIGGER IF NOT EXISTS native_subscription_immutable_delete BEFORE DELETE ON playza_native_subscription_payments
BEGIN SELECT RAISE(ABORT,'SUBSCRIPTION_PAYMENT_IMMUTABLE'); END;
CREATE TRIGGER IF NOT EXISTS native_subscription_immutable_review BEFORE UPDATE ON playza_native_subscription_payments
BEGIN
 SELECT RAISE(ABORT,'SUBSCRIPTION_PAYMENT_IMMUTABLE') WHERE OLD.status<>'pending' OR NEW.status NOT IN('approved','rejected')
 OR NEW.subscription_id IS NOT OLD.subscription_id OR NEW.user_id IS NOT OLD.user_id OR NEW.academy_id IS NOT OLD.academy_id
 OR NEW.scope_key IS NOT OLD.scope_key OR NEW.receipt_key IS NOT OLD.receipt_key OR NEW.receipt_sha256 IS NOT OLD.receipt_sha256
 OR NEW.kind IS NOT OLD.kind OR NEW.plan IS NOT OLD.plan OR NEW.billing_cycle IS NOT OLD.billing_cycle OR NEW.method IS NOT OLD.method
 OR NEW.amount_piastres IS NOT OLD.amount_piastres OR NEW.created_at IS NOT OLD.created_at;
 SELECT RAISE(ABORT,'PAYMENT_REFERENCE_ALREADY_USED') WHERE NEW.status='approved' AND (
 EXISTS(SELECT 1 FROM playza_manual_match_payments p WHERE lower(p.payment_reference)=lower(NEW.payment_reference))
 OR EXISTS(SELECT 1 FROM playza_native_training_payments p WHERE lower(p.payment_reference)=lower(NEW.payment_reference))
 OR EXISTS(SELECT 1 FROM playza_native_shop_payments p WHERE lower(p.payment_reference)=lower(NEW.payment_reference))
 OR EXISTS(SELECT 1 FROM court_owner_payouts p WHERE lower(p.payment_reference)=lower(NEW.payment_reference))
 OR EXISTS(SELECT 1 FROM playza_wallet_refunds p WHERE lower(p.transfer_reference)=lower(NEW.payment_reference) OR lower(p.original_payment_reference)=lower(NEW.payment_reference))
 OR EXISTS(SELECT 1 FROM playza_wallet_external_claims p WHERE lower(p.original_payment_reference)=lower(NEW.payment_reference))
 OR EXISTS(SELECT 1 FROM playza_native_academy_adjustments p WHERE lower(p.refund_reference)=lower(NEW.payment_reference))
 OR EXISTS(SELECT 1 FROM playza_native_admin_training_collections p WHERE lower(p.reference)=lower(NEW.payment_reference)));
END;
CREATE TRIGGER IF NOT EXISTS native_subscription_plan_no_delete BEFORE DELETE ON plan_subscriptions
BEGIN SELECT RAISE(ABORT,'SUBSCRIPTION_HISTORY_IMMUTABLE'); END;
CREATE TRIGGER IF NOT EXISTS native_subscription_plan_update_guard BEFORE UPDATE ON plan_subscriptions
BEGIN
 SELECT RAISE(ABORT,'SUBSCRIPTION_HISTORY_IMMUTABLE') WHERE NEW.id IS NOT OLD.id OR NEW.user_id IS NOT OLD.user_id OR NEW.academy_id IS NOT OLD.academy_id
 OR NEW.kind IS NOT OLD.kind OR NEW.plan IS NOT OLD.plan OR NEW.billing_cycle IS NOT OLD.billing_cycle OR NEW.amount IS NOT OLD.amount
 OR NEW.method IS NOT OLD.method OR NEW.receipt_url IS NOT OLD.receipt_url OR NEW.created_at IS NOT OLD.created_at OR OLD.receipt_status<>'pending'
 OR NEW.receipt_status NOT IN('verified','rejected') OR NOT EXISTS(SELECT 1 FROM playza_native_subscription_payments p
 WHERE p.subscription_id=OLD.id AND p.user_id=OLD.user_id AND p.receipt_key=OLD.receipt_url
 AND p.status=CASE NEW.receipt_status WHEN 'verified' THEN 'approved' ELSE 'rejected' END AND p.reviewed_at=NEW.reviewed_at AND p.reviewer_id=NEW.reviewed_by);
END;
CREATE TRIGGER IF NOT EXISTS native_subscription_verified_email AFTER UPDATE OF status ON playza_native_subscription_payments
WHEN OLD.status='pending' AND NEW.status='approved'
BEGIN
 INSERT OR IGNORE INTO playza_native_email_events(id,recipient_id,kind,item,amount_piastres,method,created_at)
 VALUES('platform-subscription:'||NEW.subscription_id,NEW.user_id,'receipt',CASE NEW.kind WHEN 'member' THEN 'Playza Member Pro' ELSE 'Playza Academy '||NEW.plan END,NEW.amount_piastres,NEW.method,NEW.reviewed_at);
END;
CREATE TRIGGER IF NOT EXISTS native_subscription_other_ref_0 BEFORE UPDATE ON playza_manual_match_payments WHEN NEW.payment_reference IS NOT NULL
BEGIN SELECT RAISE(ABORT,'PAYMENT_REFERENCE_ALREADY_USED') WHERE EXISTS(SELECT 1 FROM playza_native_subscription_payments p WHERE lower(p.payment_reference)=lower(NEW.payment_reference)); END;
CREATE TRIGGER IF NOT EXISTS native_subscription_other_ref_1 BEFORE UPDATE ON playza_native_training_payments WHEN NEW.payment_reference IS NOT NULL
BEGIN SELECT RAISE(ABORT,'PAYMENT_REFERENCE_ALREADY_USED') WHERE EXISTS(SELECT 1 FROM playza_native_subscription_payments p WHERE lower(p.payment_reference)=lower(NEW.payment_reference)); END;
CREATE TRIGGER IF NOT EXISTS native_subscription_other_ref_2 BEFORE UPDATE ON playza_native_shop_payments WHEN NEW.payment_reference IS NOT NULL
BEGIN SELECT RAISE(ABORT,'PAYMENT_REFERENCE_ALREADY_USED') WHERE EXISTS(SELECT 1 FROM playza_native_subscription_payments p WHERE lower(p.payment_reference)=lower(NEW.payment_reference)); END;
CREATE TRIGGER IF NOT EXISTS native_subscription_other_ref_3 BEFORE UPDATE ON court_owner_payouts WHEN NEW.payment_reference IS NOT NULL
BEGIN SELECT RAISE(ABORT,'PAYMENT_REFERENCE_ALREADY_USED') WHERE EXISTS(SELECT 1 FROM playza_native_subscription_payments p WHERE lower(p.payment_reference)=lower(NEW.payment_reference)); END;
CREATE TRIGGER IF NOT EXISTS native_subscription_other_ref_4 BEFORE INSERT ON playza_wallet_refunds WHEN NEW.transfer_reference IS NOT NULL
BEGIN SELECT RAISE(ABORT,'PAYMENT_REFERENCE_ALREADY_USED') WHERE EXISTS(SELECT 1 FROM playza_native_subscription_payments p WHERE lower(p.payment_reference)=lower(NEW.transfer_reference)); END;
CREATE TRIGGER IF NOT EXISTS native_subscription_other_ref_5 BEFORE INSERT ON playza_wallet_refunds WHEN NEW.original_payment_reference IS NOT NULL
BEGIN SELECT RAISE(ABORT,'PAYMENT_REFERENCE_ALREADY_USED') WHERE EXISTS(SELECT 1 FROM playza_native_subscription_payments p WHERE lower(p.payment_reference)=lower(NEW.original_payment_reference)); END;
CREATE TRIGGER IF NOT EXISTS native_subscription_other_ref_6 BEFORE INSERT ON playza_wallet_external_claims WHEN NEW.original_payment_reference IS NOT NULL
BEGIN SELECT RAISE(ABORT,'PAYMENT_REFERENCE_ALREADY_USED') WHERE EXISTS(SELECT 1 FROM playza_native_subscription_payments p WHERE lower(p.payment_reference)=lower(NEW.original_payment_reference)); END;
CREATE TRIGGER IF NOT EXISTS native_subscription_other_ref_7 BEFORE INSERT ON playza_native_academy_adjustments WHEN NEW.refund_reference IS NOT NULL
BEGIN SELECT RAISE(ABORT,'PAYMENT_REFERENCE_ALREADY_USED') WHERE EXISTS(SELECT 1 FROM playza_native_subscription_payments p WHERE lower(p.payment_reference)=lower(NEW.refund_reference)); END;
CREATE TRIGGER IF NOT EXISTS native_subscription_other_ref_8 BEFORE INSERT ON playza_native_admin_training_collections WHEN NEW.reference IS NOT NULL
BEGIN SELECT RAISE(ABORT,'PAYMENT_REFERENCE_ALREADY_USED') WHERE EXISTS(SELECT 1 FROM playza_native_subscription_payments p WHERE lower(p.payment_reference)=lower(NEW.reference)); END;
CREATE TRIGGER IF NOT EXISTS native_subscription_other_ref_20 BEFORE INSERT ON playza_manual_match_payments WHEN NEW.payment_reference IS NOT NULL
BEGIN SELECT RAISE(ABORT,'PAYMENT_REFERENCE_ALREADY_USED') WHERE EXISTS(SELECT 1 FROM playza_native_subscription_payments p WHERE lower(p.payment_reference)=lower(NEW.payment_reference)); END;
CREATE TRIGGER IF NOT EXISTS native_subscription_other_ref_21 BEFORE INSERT ON playza_native_training_payments WHEN NEW.payment_reference IS NOT NULL
BEGIN SELECT RAISE(ABORT,'PAYMENT_REFERENCE_ALREADY_USED') WHERE EXISTS(SELECT 1 FROM playza_native_subscription_payments p WHERE lower(p.payment_reference)=lower(NEW.payment_reference)); END;
CREATE TRIGGER IF NOT EXISTS native_subscription_other_ref_22 BEFORE INSERT ON playza_native_shop_payments WHEN NEW.payment_reference IS NOT NULL
BEGIN SELECT RAISE(ABORT,'PAYMENT_REFERENCE_ALREADY_USED') WHERE EXISTS(SELECT 1 FROM playza_native_subscription_payments p WHERE lower(p.payment_reference)=lower(NEW.payment_reference)); END;
CREATE TRIGGER IF NOT EXISTS native_subscription_other_ref_23 BEFORE INSERT ON court_owner_payouts WHEN NEW.payment_reference IS NOT NULL
BEGIN SELECT RAISE(ABORT,'PAYMENT_REFERENCE_ALREADY_USED') WHERE EXISTS(SELECT 1 FROM playza_native_subscription_payments p WHERE lower(p.payment_reference)=lower(NEW.payment_reference)); END;
CREATE TRIGGER IF NOT EXISTS native_subscription_other_ref_30 BEFORE UPDATE OF transfer_reference ON playza_wallet_refunds WHEN NEW.transfer_reference IS NOT NULL AND NEW.transfer_reference IS NOT OLD.transfer_reference
BEGIN SELECT RAISE(ABORT,'PAYMENT_REFERENCE_ALREADY_USED') WHERE EXISTS(SELECT 1 FROM playza_native_subscription_payments p WHERE lower(p.payment_reference)=lower(NEW.transfer_reference)); END;
CREATE TRIGGER IF NOT EXISTS native_subscription_other_ref_31 BEFORE UPDATE OF original_payment_reference ON playza_wallet_refunds WHEN NEW.original_payment_reference IS NOT NULL AND NEW.original_payment_reference IS NOT OLD.original_payment_reference
BEGIN SELECT RAISE(ABORT,'PAYMENT_REFERENCE_ALREADY_USED') WHERE EXISTS(SELECT 1 FROM playza_native_subscription_payments p WHERE lower(p.payment_reference)=lower(NEW.original_payment_reference)); END;
CREATE TRIGGER IF NOT EXISTS native_subscription_other_ref_32 BEFORE UPDATE OF original_payment_reference ON playza_wallet_external_claims WHEN NEW.original_payment_reference IS NOT NULL AND NEW.original_payment_reference IS NOT OLD.original_payment_reference
BEGIN SELECT RAISE(ABORT,'PAYMENT_REFERENCE_ALREADY_USED') WHERE EXISTS(SELECT 1 FROM playza_native_subscription_payments p WHERE lower(p.payment_reference)=lower(NEW.original_payment_reference)); END;
CREATE TRIGGER IF NOT EXISTS native_subscription_other_ref_33 BEFORE UPDATE OF refund_reference ON playza_native_academy_adjustments WHEN NEW.refund_reference IS NOT NULL AND NEW.refund_reference IS NOT OLD.refund_reference
BEGIN SELECT RAISE(ABORT,'PAYMENT_REFERENCE_ALREADY_USED') WHERE EXISTS(SELECT 1 FROM playza_native_subscription_payments p WHERE lower(p.payment_reference)=lower(NEW.refund_reference)); END;
CREATE TRIGGER IF NOT EXISTS native_subscription_other_ref_34 BEFORE UPDATE OF reference ON playza_native_admin_training_collections WHEN NEW.reference IS NOT NULL AND NEW.reference IS NOT OLD.reference
BEGIN SELECT RAISE(ABORT,'PAYMENT_REFERENCE_ALREADY_USED') WHERE EXISTS(SELECT 1 FROM playza_native_subscription_payments p WHERE lower(p.payment_reference)=lower(NEW.reference)); END;
CREATE TRIGGER IF NOT EXISTS native_subscription_receipt_purpose_guard BEFORE INSERT ON playza_runtime_receipt_claims
WHEN NEW.object_key LIKE 'runtime/subscription-receipts/%'
BEGIN SELECT RAISE(ABORT,'SUBSCRIPTION_RECEIPT_PURPOSE_REQUIRED') WHERE NOT EXISTS(
 SELECT 1 FROM plan_subscriptions p WHERE p.id=NEW.participant_id AND p.user_id=NEW.user_id
 AND p.receipt_url=NEW.object_key AND p.receipt_status='pending' AND p.method IN('instapay','e_wallet'));
END;
