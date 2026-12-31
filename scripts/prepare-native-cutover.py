"""Copy a private, consistent Playza snapshot to the NEW unbound D1/R2 pair.

Never writes the source database, never logs records/credentials/receipt paths,
never opens the new database to a site. The existing original staging snapshot
and R2 are read-only inputs. No runtime tables or financial entries are created
on the remote target until the separately approved final cutover.
"""
import concurrent.futures as cf, datetime as dt, hashlib, json, os, sqlite3, sys, threading
from pathlib import Path
from urllib.parse import quote, urlparse
import psycopg
from psycopg import sql
import requests

PROJECT='hunnsvaodzptrvvdnrva'
ACCOUNT='2fda69f448335e2fec6e419396108206'
OLD_DB='7119fd56-1d36-4e38-8aef-3cca357c0d80'
NEW_DB='51c1d4b2-fa8e-4907-8edb-f0303dc86fd9'
OLD_R2='playza-native-private'
NEW_R2='playza-native-cutover-private'
BASE='https://api.cloudflare.com/client/v4/accounts/'+ACCOUNT
ROOT=Path(__file__).resolve().parent.parent
tls=threading.local()
def canon(x): return json.dumps(x,ensure_ascii=False,separators=(',',':'),sort_keys=True,allow_nan=False)
def normalize(v): return int(v) if isinstance(v,bool) else canon(v) if isinstance(v,(dict,list)) else v
def digest(b): return hashlib.sha256(b).hexdigest()
def stamp(): return dt.datetime.now(dt.timezone.utc).isoformat()
def session():
    if not hasattr(tls,'s'):tls.s=requests.Session()
    return tls.s
def api(method,path,**kw):
    h=kw.pop('headers',{});h['Authorization']='Bearer '+os.environ['CF_TOKEN']
    r=session().request(method,BASE+path,headers=h,timeout=40,**kw)
    if not r.ok:raise RuntimeError('Cloudflare '+method+' '+str(r.status_code))
    return r
def d1(db,query,params=None):
    r=api('POST','/d1/database/'+db+'/query',json={'sql':query,'params':params or []}).json()
    if not r.get('success') or not all(i.get('success') for i in r.get('result',[])):raise RuntimeError('D1 query rejected')
    return r['result']
def rows(db,query,params=None): return d1(db,query,params)[0]['results']
def read_all(db,table):
    out=[]
    for off in range(0,1000000,500):
        page=rows(db,'SELECT * FROM "'+table+'" ORDER BY rowid LIMIT 500 OFFSET ?',[off])
        out+=page
        if len(page)<500:return out
    raise RuntimeError('Unexpected row volume')
def r2_path(bucket,key):return '/r2/buckets/'+bucket+'/objects/'+quote(key,safe='/')
def r2_read(bucket,key):return api('GET',r2_path(bucket,key)).content
def r2_write(key,data,content_type):
    # Fresh bucket only. Identical reruns are harmless; no writes to original.
    api('PUT',r2_path(NEW_R2,key),data=data,headers={'Content-Type':content_type or 'application/octet-stream'})
    if digest(r2_read(NEW_R2,key))!=digest(data):raise RuntimeError('R2 checksum mismatch')
def source_file(bucket,name):
    url='https://'+PROJECT+'.supabase.co/storage/v1/object/authenticated/'+quote(bucket,safe='')+'/'+quote(name,safe='/')
    key=os.environ['SOURCE_SERVICE'];r=session().get(url,headers={'Authorization':'Bearer '+key,'apikey':key},timeout=45)
    if r.status_code in (400,404):return None,None
    if not r.ok:raise RuntimeError('Source object read rejected: '+str(r.status_code))
    return r.content,r.headers.get('Content-Type','application/octet-stream').split(';')[0]
def copy_object(record,old_map):
    key=(record['bucket_id'],record['name']);old=old_map.get(key);content=None
    old_record=json.loads(old['source_record_json']) if old else {}\n    # The earlier migration exported eight explicit columns, not the full storage schema.\n    # Require exact equality on ALL captured fields, including metadata/owner/update time.\n    required={'id','name','metadata','owner_id','bucket_id','created_at','updated_at'}\n    same=bool(old and required.issubset(old_record) and all(k in record and record[k]==v for k,v in old_record.items()))
    if same and old.get('verified_at') and old.get('source_sha256'):
        content=r2_read(OLD_R2,key[0]+'/'+key[1]);ct=old['verified_content_type']
        if digest(content)!=old['source_sha256'] or len(content)!=old['verified_bytes']:raise RuntimeError('Original verified object integrity failure')
    else:
        content,ct=source_file(*key)
    verified=(None,None,None,None)
    if content is not None:
        r2_write(key[0]+'/'+key[1],content,ct);verified=(digest(content),len(content),ct,stamp())
    elif not (old and not old.get('verified_at') and old.get('id')==record['id'] and same):
        raise RuntimeError('Missing new or changed source object; cutover prohibited')
    owner=record.get('owner_id') or record.get('owner')
    return (record['id'],key[0],key[1],owner,canon(record),*verified)
def copy_public(record):
    data=r2_read(OLD_R2,record['r2_key'])
    if digest(data)!=record['sha256'] or len(data)!=record['bytes']:raise RuntimeError('Archived public media checksum mismatch')
    r2_write(record['r2_key'],data,record['content_type'])
    return record
def table_names(db):return [x[0] for x in db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")]
def columns(db,t):return [x[1] for x in db.execute('PRAGMA table_info("'+t+'")')]
def insert_local(db,table,records):
    cols=columns(db,table)
    if records and set(records[0])!=set(cols):raise RuntimeError('Source/target columns differ: '+table)
    if any(set(x)!=set(cols) for x in records):raise RuntimeError('Inconsistent row fields: '+table)
    stmt='INSERT INTO "'+table+'" ('+','.join('"'+c+'"' for c in cols)+') VALUES ('+','.join('?' for _ in cols)+')'
    db.executemany(stmt,([normalize(r[c]) for c in cols] for r in records))
def statement_batches(text):
    buf='';batch=[]
    for line in text.splitlines(True):
        buf+=line
        if sqlite3.complete_statement(buf):
            if len(buf.encode())>45000:raise RuntimeError('SQL statement too large')
            if sum(len(x.encode()) for x in batch)+len(buf.encode())>45000 and batch:
                yield ''.join(batch);batch=[]
            batch.append(buf);buf=''
    if batch:yield ''.join(batch)
    if buf.strip() and not all(x.strip().startswith('--') for x in buf.splitlines() if x.strip()):raise RuntimeError('Incomplete SQL')
def compare(remote,expected):
    # SQLite REAL and JSON may serialize an integral 1.0 as 1; compare amounts numerically without altering text fields.
    def norm(r):return {k:int(v) if isinstance(v,float) and v.is_integer() else v for k,v in r.items()}
    return sorted(canon(norm(x)) for x in remote)==sorted(canon(norm(x)) for x in expected)
def main():
    u=urlparse(os.environ['SOURCE_DB'])
    if PROJECT not in (u.username or '') and PROJECT not in (u.hostname or ''):raise RuntimeError('Wrong source project')
    if u.scheme not in ('postgres','postgresql') or not (u.hostname or '').endswith(('.supabase.co','.supabase.com')):raise RuntimeError('Wrong source host')
    # An unbound empty target is mandatory. Do not overwrite any previous copy.
    existing=rows(NEW_DB,"SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name<>'_cf_KV'")
    if existing:raise RuntimeError('Target not empty; stop rather than overwrite')
    old_map={(r['bucket_id'],r['object_name']):r for r in read_all(OLD_DB,'_playza_migration_storage_objects')}
    public_map=read_all(OLD_DB,'_playza_migration_public_media')
    schema=(ROOT/'cloudflare/snapshot-current-schema-20261231.sql').read_text()+'\n'+(ROOT/'cloudflare/migrations/0001_private_archive.sql').read_text()+'\n'+(ROOT/'cloudflare/migrations/0011_storage_manifest.sql').read_text()
    local=sqlite3.connect(':memory:');local.row_factory=sqlite3.Row;local.executescript(schema);local.execute('PRAGMA foreign_keys=ON')
    # All data is read from one PostgreSQL repeatable-read snapshot; no legacy sessions or recoverable tokens copied.
    with psycopg.connect(os.environ['SOURCE_DB'],connect_timeout=15,sslmode='require') as db:
        db.execute('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY')
        snapshot=db.execute('SELECT transaction_timestamp()').fetchone()[0].isoformat()
        tables=[t for t in table_names(local) if not t.startswith('_playza_')]
        actual=[x[0] for x in db.execute("SELECT table_name FROM information_schema.tables WHERE table_schema='public' ORDER BY table_name")]
        if set(tables)!=set(actual):raise RuntimeError('Source table inventory changed')
        for t in tables:
            records=[x[0] for x in db.execute(sql.SQL('SELECT to_jsonb(t) FROM public.{} t').format(sql.Identifier(t)))]
            insert_local(local,t,records)
        users=[x[0] for x in db.execute("""SELECT jsonb_build_object('id',id,'email',email,'encrypted_password',encrypted_password,'email_confirmed_at',email_confirmed_at,'confirmed_at',confirmed_at,'banned_until',banned_until,'deleted_at',deleted_at,'is_anonymous',is_anonymous,'raw_app_meta_data',raw_app_meta_data,'raw_user_meta_data',raw_user_meta_data,'created_at',created_at,'updated_at',updated_at,'phone',phone) FROM auth.users""")]
        local.executemany('INSERT INTO _playza_auth_users(id,record_json) VALUES (?,?)',[(r['id'],canon(r)) for r in users])
        identities=[x[0] for x in db.execute("""SELECT jsonb_build_object('id',id,'user_id',user_id,'provider',provider,'provider_id',provider_id,'identity_data',identity_data,'created_at',created_at,'updated_at',updated_at) FROM auth.identities""")]
        local.executemany('INSERT INTO _playza_auth_identities(id,user_id,record_json) VALUES (?,?,?)',[(r['id'],r['user_id'],canon(r)) for r in identities])
        objects=[x[0] for x in db.execute('SELECT to_jsonb(o) FROM storage.objects o')]
        buckets=[x[0] for x in db.execute('SELECT to_jsonb(b) FROM storage.buckets b')]
        # The snapshot timestamp, not this later copy time, defines the delta.
    print('Private source snapshot captured:',snapshot,'tables',len(tables),'accounts',len(users),'identities',len(identities),'storage records',len(objects),flush=True)
    with cf.ThreadPoolExecutor(max_workers=8) as pool:
        results=list(pool.map(lambda r:copy_object(r,old_map),objects))
        public_results=list(pool.map(copy_public,public_map))
    local.executemany('INSERT INTO _playza_migration_storage_objects(id,bucket_id,object_name,owner_id,source_record_json,source_sha256,verified_bytes,verified_content_type,verified_at) VALUES (?,?,?,?,?,?,?,?,?)',results)
    local.executemany('INSERT INTO _playza_migration_storage_buckets(id,record_json) VALUES (?,?)',[(r['id'],canon(r)) for r in buckets])
    insert_local(local,'_playza_migration_public_media',public_results)
    # Current approved receipts must have an exact verified source key; historical missing files are preserved as metadata only.
    missing=local.execute("""SELECT count(*) FROM friendly_game_participants p JOIN friendly_games g ON g.id=p.game_id WHERE g.status IN('open','full') AND p.pay_status='approved' AND p.pay_receipt_url IS NOT NULL AND trim(p.pay_receipt_url)<>'' AND NOT EXISTS(SELECT 1 FROM _playza_migration_storage_objects s WHERE s.bucket_id='game-fee-receipts' AND s.verified_at IS NOT NULL AND p.pay_receipt_url IN(s.object_name,'game-fee-receipts/'||s.object_name))""").fetchone()[0]
    if missing:raise RuntimeError('Current approved receipt missing')
    print('Verified storage objects:',sum(r[5] is not None for r in results),'historical unavailable:',sum(r[5] is None for r in results),'public media:',len(public_results),flush=True)
    local.execute('INSERT INTO _playza_migration_audit(id,details) VALUES (?,?)',('cutover-prepare',canon({'snapshot':snapshot,'mode':'private-preparation','storage_verified':sum(r[5] is not None for r in results),'storage_missing':sum(r[5] is None for r in results)})))
    local.commit()
    # Dry-run every runtime migration, with receipt provenance and source checks, in a disposable clone only.
    trial=sqlite3.connect(':memory:');local.backup(trial);trial.execute('PRAGMA foreign_keys=ON')
    for f in sorted((ROOT/'cloudflare/migrations').glob('*.sql')):
        n=int(f.name.split('_')[0])
        if n in (1,2,11):continue
        if n==10:trial.executescript((ROOT/'scripts/reconcile-playza-imported-receipts.sql').read_text())
        if n==14:trial.executescript((ROOT/'scripts/reconcile-playza-imported-training-receipts.sql').read_text())
        trial.executescript(f.read_text())
    if trial.execute('PRAGMA integrity_check').fetchone()[0]!='ok' or trial.execute('PRAGMA foreign_key_check').fetchone():raise RuntimeError('Runtime migration integrity failed')
    print('All runtime migrations and receipt reconciliation passed private SQLite clone.',flush=True)
    # Remote fresh D1 remains pre-runtime so it is safe to reconcile the final delta.
    for batch in statement_batches(schema):d1(NEW_DB,batch)
    total=0
    # FK archive identity rows must follow users.
    ordered=sorted(table_names(local),key=lambda t:(t=='_playza_auth_identities',t))
    for table in ordered:
        records=[dict(x) for x in local.execute('SELECT * FROM "'+table+'"')]
        cols=columns(local,table)
        group=[];payload_len=2
        column_sql=','.join('"'+c+'"' for c in cols)
        extract=','.join("json_extract(value,'$["+str(i)+"]')" for i in range(len(cols)))
        query='INSERT INTO "'+table+'"('+column_sql+') SELECT '+extract+' FROM json_each(?)'
        def write(group):
            if group:d1(NEW_DB,query,[canon(group)])
        for rec in records:
            values=[rec[c] for c in cols];size=len(canon(values).encode('utf-8'))+1
            if size>70000:raise RuntimeError('Single source row exceeds safe D1 request bound')
            if group and size+payload_len>40000:write(group);group=[];payload_len=2
            group.append(values);payload_len+=size
        write(group)
        actual_rows=read_all(NEW_DB,table)
        if not compare(actual_rows,records):raise RuntimeError('D1 canonical row comparison mismatch: '+table)
        total+=len(records)
    print('Verified all D1 table values and counts:',len(ordered),'tables',total,'rows. No traffic switched.',flush=True)
if __name__=='__main__':
    try:main()
    except Exception as e:
        # Only controlled RuntimeError messages have no data; SQL driver errors may include private values.
        print('Preparation failed:',str(e) if type(e) is RuntimeError else type(e).__name__,flush=True);sys.exit(1)
