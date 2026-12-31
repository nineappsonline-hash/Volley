"""Final private copy, only after the owner-approved source write freeze.

No route change or source database write happens here. Strict guard and exact
prepared-D1 checks are required before any destination changes; no real
booking/refund is created. Existing target is unbound standby, not live.
"""
import importlib.util, concurrent.futures as cf, sqlite3, sys, os
from pathlib import Path
from psycopg import sql
import psycopg, json
spec=importlib.util.spec_from_file_location("prepare",Path(__file__).with_name("prepare-native-cutover.py"))
p=importlib.util.module_from_spec(spec);spec.loader.exec_module(p)
def guarded(db):
    result=db.execute("""SELECT count(*) FROM (
      SELECT schemaname,tablename FROM pg_catalog.pg_tables WHERE schemaname='public'
      UNION ALL SELECT 'auth','users' UNION ALL SELECT 'auth','identities'
      UNION ALL SELECT 'storage','objects' UNION ALL SELECT 'storage','buckets') x
      WHERE NOT EXISTS(SELECT 1 FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_class c ON c.oid=t.tgrelid JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
       WHERE n.nspname=x.schemaname AND c.relname=x.tablename AND t.tgname='playza_cloudflare_cutover_guard_20261231' AND t.tgenabled IN('O','A'))""").fetchone()[0]
    storage=db.execute("""SELECT count(*) FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_class c ON c.oid=t.tgrelid JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='storage' AND c.relname='objects' AND t.tgname='playza_cloudflare_cutover_storage_update_20261231' AND t.tgenabled IN('O','A')""").fetchone()[0]
    if result or storage!=1:raise RuntimeError('Source write guard not fully installed; no final sync')
def dump_source(local, old):
    with psycopg.connect(os.environ['SOURCE_DB'],connect_timeout=10,sslmode='require') as db:
        db.execute('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY')
        guarded(db)
        snapshot=db.execute('SELECT transaction_timestamp()').fetchone()[0].isoformat()
        tables=[t for t in p.table_names(local) if not t.startswith('_playza_')]
        if set(tables)!={x[0] for x in db.execute("SELECT table_name FROM information_schema.tables WHERE table_schema='public'")}:raise RuntimeError('Source inventory changed')
        for t in tables:
            p.insert_local(local,t,[r[0] for r in db.execute(sql.SQL('SELECT to_jsonb(t) FROM public.{} t').format(sql.Identifier(t)))])
        users=[x[0] for x in db.execute("""SELECT jsonb_build_object('id',id,'email',email,'encrypted_password',encrypted_password,'email_confirmed_at',email_confirmed_at,'confirmed_at',confirmed_at,'banned_until',banned_until,'deleted_at',deleted_at,'is_anonymous',is_anonymous,'raw_app_meta_data',raw_app_meta_data,'raw_user_meta_data',raw_user_meta_data,'created_at',created_at,'updated_at',updated_at,'phone',phone) FROM auth.users""")]
        ids=[x[0] for x in db.execute("""SELECT jsonb_build_object('id',id,'user_id',user_id,'provider',provider,'provider_id',provider_id,'identity_data',identity_data,'created_at',created_at,'updated_at',updated_at) FROM auth.identities""")]
        for table,items in [('_playza_auth_users',users),('_playza_auth_identities',ids)]:
            existing={r['id']:r for r in old[table]}
            for r in items:
                data={'id':r['id'],'record_json':p.canon(r),'imported_at':existing.get(r['id'],{}).get('imported_at',snapshot)}
                if table.endswith('identities'):data['user_id']=r['user_id']
                p.insert_local(local,table,[data])
        objects=[x[0] for x in db.execute('SELECT to_jsonb(o) FROM storage.objects o')]
        buckets=[x[0] for x in db.execute('SELECT to_jsonb(b) FROM storage.buckets b')]
    return snapshot,objects,buckets
def refresh_object(record,old_map):
    key=(record['bucket_id'],record['name']);old=old_map.get(key)
    stable=lambda r:{k:v for k,v in r.items() if k!='last_accessed_at'}
    same=old and stable(json.loads(old['source_record_json']))==stable(record)
    owner=record.get('owner_id') or record.get('owner')
    if same:
        if old.get('verified_at'):
            b=p.r2_read(p.NEW_R2,key[0]+'/'+key[1])
            if p.digest(b)!=old['source_sha256'] or len(b)!=old['verified_bytes']:raise RuntimeError('Prepared object checksum changed')
        return (record['id'],*key,owner,p.canon(record),old['source_sha256'],old['verified_bytes'],old['verified_content_type'],old['verified_at'])
    data,ct=p.source_file(*key)
    if data is None:raise RuntimeError('New/changed source receipt or media unavailable under freeze')
    p.r2_write(key[0]+'/'+key[1],data,ct)
    return (record['id'],*key,owner,p.canon(record),p.digest(data),len(data),ct,p.stamp())
def migrate(db):
    for f in sorted((p.ROOT/'cloudflare/migrations').glob('*.sql')):
        n=int(f.name.split('_')[0])
        if n in (1,2,11):continue
        pre=None
        if n==10:pre=p.ROOT/'scripts/reconcile-playza-imported-receipts.sql'
        if n==14:pre=p.ROOT/'scripts/reconcile-playza-imported-training-receipts.sql'
        if pre:db(pre.read_text())
        db(f.read_text())
def write_table(local,t):
    records=[dict(x) for x in local.execute('SELECT * FROM "'+t+'"')]
    cols=p.columns(local,t);extract=','.join("json_extract(value,'$["+str(i)+"]')" for i in range(len(cols)))
    query='INSERT INTO "'+t+'"('+','.join('"'+c+'"' for c in cols)+') SELECT '+extract+' FROM json_each(?)'
    batch=[];size=2
    for r in records:
        values=[r[c] for c in cols];n=len(p.canon(values).encode())+1
        if n>70000:raise RuntimeError('Oversized row')
        if batch and size+n>40000:p.d1(p.NEW_DB,query,[p.canon(batch)]);batch=[];size=2
        batch.append(values);size+=n
    if batch:p.d1(p.NEW_DB,query,[p.canon(batch)])
def main():
    if os.environ.get('PLAYZA_FINAL_PHASE')!='user-approved-freeze':raise RuntimeError('Final mode not authorized')
    # Validate the exact legacy source and exact unbound prepared target.
    u=p.urlparse(os.environ['SOURCE_DB'])
    if p.PROJECT not in (u.username or '') and p.PROJECT not in (u.hostname or ''):raise RuntimeError('Wrong source project')
    if u.scheme not in ('postgres','postgresql') or not (u.hostname or '').endswith(('.supabase.co','.supabase.com')):raise RuntimeError('Wrong source host')
    names={r['name'] for r in p.rows(p.NEW_DB,"SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name<>'_cf_KV'")}
    if 'playza_runtime_sessions' in names:raise RuntimeError('Runtime already initialized; do not overwrite')
    previous=p.rows(p.NEW_DB,"SELECT details FROM _playza_migration_audit WHERE id='cutover-prepare'")
    if len(previous)!=1 or json.loads(previous[0]['details']).get('mode')!='private-preparation':raise RuntimeError('Prepared snapshot marker missing')
    # Production API must still be a stub, and live Worker must not point to new D1.
    for name in ['playza-staging','playza-native-prod-api']:
        settings=p.api('GET','/workers/scripts/'+name+'/settings').json()['result']
        if any(x.get('type')=='d1' and (x.get('id')==p.NEW_DB or x.get('database_id')==p.NEW_DB) for x in settings.get('bindings',[])):raise RuntimeError('Destination is already bound; abort')
    old={t:p.read_all(p.NEW_DB,t) for t in names}
    local=sqlite3.connect(':memory:');local.row_factory=sqlite3.Row
    schema=(p.ROOT/'cloudflare/snapshot-current-schema-20261231.sql').read_text()+'\n'+(p.ROOT/'cloudflare/migrations/0001_private_archive.sql').read_text()+'\n'+(p.ROOT/'cloudflare/migrations/0011_storage_manifest.sql').read_text()
    local.executescript(schema);local.execute('PRAGMA foreign_keys=ON')
    if set(p.table_names(local))!=names:raise RuntimeError('Prepared schema changed')
    snapshot,objects,buckets=dump_source(local,old)
    print('Final read-only snapshot:',snapshot,flush=True)
    old_map={(r['bucket_id'],r['object_name']):r for r in old['_playza_migration_storage_objects']}
    with cf.ThreadPoolExecutor(max_workers=8) as pool: storage=list(pool.map(lambda r:refresh_object(r,old_map),objects))
    local.executemany('INSERT INTO _playza_migration_storage_objects(id,bucket_id,object_name,owner_id,source_record_json,source_sha256,verified_bytes,verified_content_type,verified_at) VALUES (?,?,?,?,?,?,?,?,?)',storage)
    local.executemany('INSERT INTO _playza_migration_storage_buckets(id,record_json) VALUES (?,?)',[(r['id'],p.canon(r)) for r in buckets])
    p.insert_local(local,'_playza_migration_public_media',old['_playza_migration_public_media'])
    p.insert_local(local,'_playza_migration_audit',old['_playza_migration_audit'])
    missing=local.execute("""SELECT count(*) FROM friendly_game_participants p JOIN friendly_games g ON g.id=p.game_id WHERE g.status IN('open','full') AND p.pay_status='approved' AND p.pay_receipt_url IS NOT NULL AND trim(p.pay_receipt_url)<>'' AND NOT EXISTS(SELECT 1 FROM _playza_migration_storage_objects s WHERE s.bucket_id='game-fee-receipts' AND s.verified_at IS NOT NULL AND p.pay_receipt_url IN(s.object_name,'game-fee-receipts/'||s.object_name))""").fetchone()[0]
    if missing:raise RuntimeError('Current approved receipt missing')
    local.execute('INSERT INTO _playza_migration_audit(id,details) VALUES (?,?)',('cutover-final',p.canon({'snapshot':snapshot,'mode':'guarded-final','storage_verified':sum(r[5] is not None for r in storage)})))
    local.commit()
    # Trial migrations first; do not initialize runtime remotely if source violates a guard.
    trial=sqlite3.connect(':memory:');trial.row_factory=sqlite3.Row;local.backup(trial);trial.execute('PRAGMA foreign_keys=ON')
    migrate(trial.executescript)
    if trial.execute('PRAGMA integrity_check').fetchone()[0]!='ok' or trial.execute('PRAGMA foreign_key_check').fetchone():raise RuntimeError('Final trial migration integrity failed')
    print('Private clone migrations and receipt reconciliation passed.',flush=True)
    changed=[t for t in p.table_names(local) if not p.compare(old[t],[dict(x) for x in local.execute('SELECT * FROM "'+t+'"')])]
    if any(t in changed for t in ['_playza_auth_users','_playza_auth_identities']):
        changed=list(set(changed)|{'_playza_auth_users','_playza_auth_identities'})
    # The target is private and unbound; replace changed copied tables only,
    # in FK order. If any failure occurs, never proceed to route switch.
    for t in sorted(changed,key=lambda t:(t!='_playza_auth_identities',t)):p.d1(p.NEW_DB,'DELETE FROM "'+t+'"')
    for t in sorted(changed,key=lambda t:(t=='_playza_auth_identities',t)):write_table(local,t)
    for t in changed:
        if not p.compare(p.read_all(p.NEW_DB,t),[dict(x) for x in local.execute('SELECT * FROM "'+t+'"')]):raise RuntimeError('Final delta mismatch: '+t)
    print('Verified final delta',len(changed),'changed tables.',flush=True)
    def remote_script(sqltext):
        for batch in p.statement_batches(sqltext):p.d1(p.NEW_DB,batch)
    migrate(remote_script)
    # Every table after native guards must match the exact local trial counts.
    for t in p.table_names(trial):
        expected=trial.execute('SELECT count(*) FROM "'+t+'"').fetchone()[0]
        actual=p.rows(p.NEW_DB,'SELECT count(*) n FROM "'+t+'"')[0]['n']
        if actual!=expected:raise RuntimeError('Final runtime count mismatch: '+t)
    critical=['_playza_auth_users','_playza_auth_identities','profiles','friendly_games','friendly_game_participants','friendly_game_rent_payments','kashier_orders','academy_training_bookings','shop_orders','_playza_migration_storage_objects','_playza_migration_receipt_ref_map','_playza_migration_training_receipt_map','playza_runtime_uploads','playza_runtime_receipt_hashes','playza_runtime_receipt_claims','playza_wallet_entries','playza_wallet_refunds','playza_wallet_external_claims']
    # Only the migration timestamp can differ across the two independent runs.
    def canonical_rows(rs,t):return [{k:v for k,v in r.items() if not (t.startswith('_playza_migration_') and k=='migrated_at')} for r in rs]
    for t in critical:
        a=canonical_rows(p.read_all(p.NEW_DB,t),t)
        b=canonical_rows([dict(r) for r in trial.execute('SELECT * FROM "'+t+'"')],t)
        if not p.compare(a,b):raise RuntimeError('Critical final row mismatch: '+t)
    print('Identity, booking, receipt and financial rows exactly reconciled.',flush=True)
    # Recheck guard is still active with a brand-new read-only source transaction.
    with psycopg.connect(os.environ['SOURCE_DB'],connect_timeout=10,sslmode='require') as db:
        db.execute('SET TRANSACTION READ ONLY');guarded(db)
    print('Final runtime ready, all table counts match. No traffic switched.',flush=True)
if __name__=='__main__':
    try:main()
    except Exception as e:print('Final preparation failed:',str(e) if type(e) is RuntimeError else type(e).__name__,flush=True);sys.exit(1)
