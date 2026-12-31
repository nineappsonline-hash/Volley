-- OFFLINE candidate only. Run after an exact final source delta, all R2 objects
-- independently byte-verified, and migrations 0003 + receipt hash table created,
-- BEFORE 0010's paid-participant guard is installed. Never run on live source.
-- No guessed payer ownership, no fake payment approval, no financial ledger write.
-- Preserve every mapped participant's original reference; ambiguous/missing
-- receipts remain unchanged and non-refundable until manually reconciled.
CREATE TABLE IF NOT EXISTS playza_runtime_receipt_hashes(
 object_key TEXT PRIMARY KEY REFERENCES playza_runtime_uploads(object_key),
 owner_id TEXT NOT NULL,
 sha256 TEXT NOT NULL CHECK(length(sha256)=64)
);
WITH refs AS (
 SELECT p.pay_receipt_url AS old_ref,
        coalesce(p.sponsor_participant_id,p.id) AS root_id,
        root.member_id AS payer_id,p.game_id,p.id AS participant_id
 FROM friendly_game_participants p
 JOIN friendly_game_participants root ON root.id=coalesce(p.sponsor_participant_id,p.id)
 WHERE p.pay_receipt_url IS NOT NULL AND trim(p.pay_receipt_url)<>''
   AND p.pay_receipt_url NOT LIKE 'game-fee-receipts/%'
   AND root.member_id IS NOT NULL AND root.sponsor_participant_id IS NULL
), grouped AS (
 SELECT old_ref,min(root_id) AS root_id,min(payer_id) AS payer_id,min(game_id) AS game_id
 FROM refs GROUP BY old_ref
 HAVING count(DISTINCT root_id)=1 AND count(DISTINCT payer_id)=1 AND count(DISTINCT game_id)=1
), eligible AS (
 SELECT g.*,s.source_sha256,s.verified_at,'game-fee-receipts/'||s.object_name AS new_ref
 FROM grouped g
 JOIN _playza_migration_storage_objects s ON s.bucket_id='game-fee-receipts' AND s.object_name=g.old_ref
 WHERE s.owner_id=g.payer_id AND instr(g.old_ref,g.payer_id||'/')=1
   AND s.verified_at IS NOT NULL AND length(s.source_sha256)=64
   AND s.verified_bytes BETWEEN 1 AND 5242880
   AND s.verified_content_type IN('image/jpeg','image/png','image/webp')
   AND NOT EXISTS(SELECT 1 FROM _playza_migration_storage_objects d
    WHERE d.bucket_id='game-fee-receipts' AND d.verified_at IS NOT NULL
      AND d.source_sha256=s.source_sha256 AND d.object_name<>s.object_name)
   AND NOT EXISTS(SELECT 1 FROM academy_training_bookings t WHERE t.receipt_path IN(g.old_ref,'game-fee-receipts/'||g.old_ref))
   AND NOT EXISTS(SELECT 1 FROM friendly_game_rent_payments t WHERE t.pay_receipt_url IN(g.old_ref,'game-fee-receipts/'||g.old_ref))
   AND NOT EXISTS(SELECT 1 FROM shop_orders t WHERE t.receipt_url IN(g.old_ref,'game-fee-receipts/'||g.old_ref))
   AND NOT EXISTS (SELECT 1 FROM friendly_game_participants x
     WHERE x.pay_receipt_url=g.old_ref AND (coalesce(x.sponsor_participant_id,x.id)<>g.root_id OR x.game_id<>g.game_id))
)
INSERT INTO _playza_migration_receipt_ref_map(participant_id,root_participant_id,payer_id,old_reference,new_reference,source_sha256)
SELECT r.participant_id,e.root_id,e.payer_id,e.old_ref,e.new_ref,e.source_sha256
FROM refs r JOIN eligible e ON e.old_ref=r.old_ref
WHERE NOT EXISTS(SELECT 1 FROM _playza_migration_receipt_ref_map m WHERE m.participant_id=r.participant_id);
INSERT OR IGNORE INTO playza_runtime_uploads(object_key,owner_id,content_type,byte_length,created_at)
SELECT DISTINCT m.new_reference,m.payer_id,s.verified_content_type,s.verified_bytes,s.verified_at
FROM _playza_migration_receipt_ref_map m
JOIN _playza_migration_storage_objects s ON s.bucket_id='game-fee-receipts' AND s.object_name=m.old_reference
WHERE s.source_sha256=m.source_sha256 AND s.verified_at IS NOT NULL;
INSERT OR IGNORE INTO playza_runtime_receipt_hashes(object_key,owner_id,sha256)
SELECT DISTINCT new_reference,payer_id,source_sha256 FROM _playza_migration_receipt_ref_map;
INSERT OR IGNORE INTO playza_runtime_receipt_claims(object_key,participant_id,user_id)
SELECT DISTINCT new_reference,root_participant_id,payer_id FROM _playza_migration_receipt_ref_map;
-- The old reference remains in the immutable offline provenance map. Only
-- rows whose owner, root and metadata still agree are rewritten.
UPDATE friendly_game_participants
SET pay_receipt_url=(SELECT m.new_reference FROM _playza_migration_receipt_ref_map m WHERE m.participant_id=friendly_game_participants.id)
WHERE EXISTS (
 SELECT 1 FROM _playza_migration_receipt_ref_map m
 JOIN playza_runtime_uploads u ON u.object_key=m.new_reference AND u.owner_id=m.payer_id
 JOIN playza_runtime_receipt_hashes h ON h.object_key=u.object_key AND h.owner_id=u.owner_id AND h.sha256=m.source_sha256
 JOIN playza_runtime_receipt_claims c ON c.object_key=u.object_key AND c.user_id=u.owner_id AND c.participant_id=m.root_participant_id
 WHERE m.participant_id=friendly_game_participants.id AND m.old_reference=friendly_game_participants.pay_receipt_url
);
