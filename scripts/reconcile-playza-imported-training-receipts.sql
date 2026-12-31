-- Final isolated copy only, after verified storage/delta and runtime upload/hash
-- schema, BEFORE native training immutability/claim guards. Unverified and
-- conflicting source references stay untouched; never auto-approve a payment.
CREATE TABLE IF NOT EXISTS _playza_migration_training_receipt_map(
 booking_id TEXT PRIMARY KEY NOT NULL,payer_id TEXT NOT NULL,old_reference TEXT NOT NULL,
 new_reference TEXT NOT NULL,source_sha256 TEXT NOT NULL,migrated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT OR IGNORE INTO _playza_migration_training_receipt_map(booking_id,payer_id,old_reference,new_reference,source_sha256)
SELECT b.id,b.member_id,b.receipt_path,'game-fee-receipts/'||s.object_name,s.source_sha256
FROM academy_training_bookings b JOIN _playza_migration_storage_objects s ON s.bucket_id='game-fee-receipts' AND s.object_name=b.receipt_path
WHERE b.member_id IS NOT NULL AND instr(b.receipt_path,b.member_id||'/')=1
 AND s.owner_id=b.member_id AND s.verified_at IS NOT NULL AND length(s.source_sha256)=64
 AND s.verified_bytes BETWEEN 1 AND 5242880 AND s.verified_content_type IN('image/jpeg','image/png','image/webp')
 AND NOT EXISTS(SELECT 1 FROM _playza_migration_storage_objects x WHERE x.bucket_id=s.bucket_id AND x.verified_at IS NOT NULL AND x.source_sha256=s.source_sha256 AND x.object_name<>s.object_name)
 AND NOT EXISTS(SELECT 1 FROM academy_training_bookings x WHERE x.id<>b.id AND x.receipt_path IN(b.receipt_path,'game-fee-receipts/'||b.receipt_path))
 AND NOT EXISTS(SELECT 1 FROM friendly_game_participants p WHERE p.pay_receipt_url IN(b.receipt_path,'game-fee-receipts/'||b.receipt_path))
 AND NOT EXISTS(SELECT 1 FROM friendly_game_rent_payments p WHERE p.pay_receipt_url IN(b.receipt_path,'game-fee-receipts/'||b.receipt_path))
 AND NOT EXISTS(SELECT 1 FROM shop_orders p WHERE p.receipt_url IN(b.receipt_path,'game-fee-receipts/'||b.receipt_path))
 AND NOT EXISTS(SELECT 1 FROM playza_runtime_receipt_claims c JOIN playza_runtime_receipt_hashes h ON h.object_key=c.object_key WHERE h.sha256=s.source_sha256 AND (c.participant_id<>b.id OR c.user_id<>b.member_id));
INSERT OR IGNORE INTO playza_runtime_uploads(object_key,owner_id,content_type,byte_length,created_at)
SELECT m.new_reference,m.payer_id,s.verified_content_type,s.verified_bytes,s.verified_at FROM _playza_migration_training_receipt_map m
JOIN _playza_migration_storage_objects s ON s.bucket_id='game-fee-receipts' AND s.object_name=m.old_reference AND s.source_sha256=m.source_sha256 AND s.owner_id=m.payer_id AND s.verified_at IS NOT NULL;
INSERT OR IGNORE INTO playza_runtime_receipt_hashes(object_key,owner_id,sha256)
SELECT new_reference,payer_id,source_sha256 FROM _playza_migration_training_receipt_map;
INSERT OR IGNORE INTO playza_runtime_receipt_claims(object_key,participant_id,user_id)
SELECT new_reference,booking_id,payer_id FROM _playza_migration_training_receipt_map;
UPDATE academy_training_bookings SET receipt_path=(SELECT m.new_reference FROM _playza_migration_training_receipt_map m WHERE m.booking_id=academy_training_bookings.id)
WHERE EXISTS(SELECT 1 FROM _playza_migration_training_receipt_map m JOIN playza_runtime_uploads u ON u.object_key=m.new_reference AND u.owner_id=m.payer_id JOIN playza_runtime_receipt_hashes h ON h.object_key=u.object_key AND h.owner_id=u.owner_id AND h.sha256=m.source_sha256 JOIN playza_runtime_receipt_claims c ON c.object_key=u.object_key AND c.user_id=u.owner_id AND c.participant_id=m.booking_id
 WHERE m.booking_id=academy_training_bookings.id AND m.old_reference=academy_training_bookings.receipt_path AND m.payer_id=academy_training_bookings.member_id);
