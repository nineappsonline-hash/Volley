"""Synthetic import snapshot only; never touches real records."""
from pathlib import Path
import sqlite3,uuid,json
root=Path(__file__).resolve().parents[1]
db=sqlite3.connect(':memory:')
def run(path):db.executescript((root/path).read_text())
def uid():return str(uuid.uuid4())
run('cloudflare/snapshot-current-schema-20261231.sql')
run('cloudflare/migrations/0003_runtime.sql')
run('cloudflare/migrations/0011_storage_manifest.sql')
payer,other,game=uid(),uid(),uid()
for person in (payer,other):
 db.execute('INSERT INTO _playza_auth_users(id,record_json) VALUES(?,?)',(person,json.dumps({'id':person,'email':person+'@example.test'})))
db.execute("INSERT INTO friendly_games(id,creator_id,status,is_public,creation_payment_approved,max_players,host_pays,game_date,start_time,share_price) VALUES(?,?,'open',1,1,10,0,'2099-01-01','20:00:00',100)",(game,other))
# Historical imports occur before trigger installation; this synthetic fixture
# adds an ordinary paid group with verified owner and one deliberately bad proof.
def part(pid,member,rootid,key):
 db.execute("INSERT INTO friendly_game_participants(id,game_id,member_id,sponsor_participant_id,role,is_waitlisted,share_amount,pay_method,pay_receipt_url,pay_status) VALUES(?,?,?,?,'player',0,100,'instapay',?,'approved')",(pid,game,member,rootid,key))
valid=payer+'/good.jpg';bad=other+'/bad.jpg';missing=other+'/missing.jpg';rootid,guestid,badid=uid(),uid(),uid()
part(rootid,payer,None,valid);part(guestid,None,rootid,valid);part(badid,other,None,bad)
def obj(name,owner,digest,verified):
 db.execute("INSERT INTO _playza_migration_storage_objects(id,bucket_id,object_name,owner_id,source_record_json,source_sha256,verified_bytes,verified_content_type,verified_at) VALUES(?,'game-fee-receipts',?,?,'{}',?,100,'image/jpeg',?)",(uid(),name,owner,digest,verified))
obj(valid,payer,'a'*64,'2026-12-31');obj(bad,payer,'b'*64,'2026-12-31')
# A repeated object hash elsewhere makes that receipt ambiguous.
obj(missing,other,'c'*64,None)
run('scripts/reconcile-playza-imported-receipts.sql')
assert db.execute("SELECT pay_receipt_url FROM friendly_game_participants WHERE id=?",(rootid,)).fetchone()[0]=='game-fee-receipts/'+valid
assert db.execute("SELECT pay_receipt_url FROM friendly_game_participants WHERE id=?",(guestid,)).fetchone()[0]=='game-fee-receipts/'+valid
assert db.execute("SELECT pay_receipt_url FROM friendly_game_participants WHERE id=?",(badid,)).fetchone()[0]==bad
assert db.execute("SELECT count(*) FROM _playza_migration_receipt_ref_map").fetchone()[0]==2
assert db.execute("SELECT participant_id,user_id FROM playza_runtime_receipt_claims").fetchone()==(rootid,payer)
run('scripts/reconcile-playza-imported-receipts.sql')
assert db.execute("SELECT count(*) FROM _playza_migration_receipt_ref_map").fetchone()[0]==2
assert db.execute("SELECT count(*) FROM playza_runtime_receipt_claims").fetchone()[0]==1
print("PASS: actual source structural schema; verified owner group, guest, invalid ownership, preserved original reference, idempotent replay")
# Training and match references use the same private bucket but distinct domains.
tid=uid();training=payer+'/training.jpg';obj(training,payer,'d'*64,'2026-12-31')
db.execute("INSERT INTO academy_training_bookings(id,member_id,amount,status,receipt_path) VALUES(?,?,100,'submitted',?)",(tid,payer,training))
conflict=uid();db.execute("INSERT INTO academy_training_bookings(id,member_id,amount,status,receipt_path) VALUES(?,?,100,'submitted',?)",(conflict,payer,valid))
run('scripts/reconcile-playza-imported-training-receipts.sql')
assert db.execute("SELECT receipt_path,status FROM academy_training_bookings WHERE id=?",(tid,)).fetchone()==('game-fee-receipts/'+training,'submitted')
assert db.execute("SELECT receipt_path FROM academy_training_bookings WHERE id=?",(conflict,)).fetchone()[0]==valid
assert db.execute("SELECT participant_id,user_id FROM playza_runtime_receipt_claims WHERE object_key=?",('game-fee-receipts/'+training,)).fetchone()==(tid,payer)
run('scripts/reconcile-playza-imported-training-receipts.sql')
assert db.execute("SELECT count(*) FROM _playza_migration_training_receipt_map").fetchone()[0]==1
print("PASS: training receipt owner provenance, cross-domain collision rejected and status preserved")
