"""Read-only source storage copy to a dedicated private Cloudflare staging bucket.
No record contents, filenames, URLs with object paths or credential values are printed.
"""
import base64, concurrent.futures, hashlib, json, os, sys, time, urllib.error, urllib.parse, urllib.request
SOURCE="https://hunnsvaodzptrvvdnrva.supabase.co"
ACCOUNT="2fda69f448335e2fec6e419396108206"
DATABASE="7119fd56-1d36-4e38-8aef-3cca357c0d80"
BUCKET="playza-native-private"
CF="https://api.cloudflare.com/client/v4/accounts/"+ACCOUNT
SOURCE_PROJECT="hunnsvaodzptrvvdnrva"
MAX=12*1024*1024
def request(url,headers,method="GET",data=None):
    try:
        with urllib.request.urlopen(urllib.request.Request(url,headers=headers,method=method,data=data),timeout=60) as r:
            payload=r.read(MAX+1)
            if len(payload)>MAX: raise RuntimeError("PAYLOAD_LIMIT")
            return r.status,payload,dict(r.headers)
    except urllib.error.HTTPError as e:
        return e.code,b"",{}
    except (urllib.error.URLError,TimeoutError):
        return 0,b"",{}
def valid_service(k):
    if not k:return False
    if k.startswith("sb_secret_"):return True
    try:
        p=k.split(".")[1];v=json.loads(base64.urlsafe_b64decode(p+"="*(-len(p)%4)))
        return v.get("role")=="service_role" and v.get("ref")==SOURCE_PROJECT
    except Exception:return False
service=next((k for k in [os.environ.get("PLAYZA_TARGET_SERVICE_ROLE_KEY"),os.environ.get("PLAYZA_SUPABASE_SERVICE_ROLE_KEY"),os.environ.get("SUPABASE_SERVICE_ROLE_KEY")] if valid_service(k)),None)
if not service:
    print("BLOCKED: current Playza service-role credential is not configured in the repository.")
    sys.exit(2)
source_headers={"Authorization":"Bearer "+service,"apikey":service}
sc,_,_=request(SOURCE+"/storage/v1/bucket",source_headers)
if sc!=200:
    print("BLOCKED: source storage access rejected (HTTP %s)."%sc)
    sys.exit(2)
cf_token=None
for candidate in [os.environ.get("PLAYZA_CLOUDFLARE_API_TOKEN"),os.environ.get("CLOUDFLARE_API_TOKEN")]:
    if not candidate:continue
    headers={"Authorization":"Bearer "+candidate}
    status,data,_=request(CF+"/r2/buckets/"+BUCKET,headers)
    if status==200:
        cf_token=candidate;break
if not cf_token:
    print("BLOCKED: current Cloudflare account R2 permission is not configured in the repository.")
    sys.exit(2)
cf_headers={"Authorization":"Bearer "+cf_token}
def query(sql,params=None):
    status,data,_=request(CF+"/d1/database/"+DATABASE+"/query",{**cf_headers,"Content-Type":"application/json"},"POST",json.dumps({"sql":sql,"params":params or []}).encode())
    if status!=200:raise RuntimeError("D1_HTTP_"+str(status))
    body=json.loads(data)
    if not body.get("success") or not body["result"][0]["success"]:raise RuntimeError("D1_QUERY")
    return body["result"][0]["results"]
try:
    objects=query("SELECT id,bucket_id,object_name FROM _playza_migration_storage_objects WHERE verified_at IS NULL ORDER BY id")
except Exception:
    print("BLOCKED: Cloudflare D1 snapshot read permission is unavailable.")
    sys.exit(2)
if len(objects)==0:
    print("No unverified storage objects remain.")
    sys.exit(0)
print("Verified current source and private staging destination; objects to copy:",len(objects),flush=True)
def transfer(obj):
    for retry in range(2):
        try:
            b=obj["bucket_id"];p=obj["object_name"];oid=obj["id"]
            if b not in ("avatars","game-fee-receipts") or not p or p.startswith("/") or any(part in ("",".","..") for part in p.split("/")):raise RuntimeError("INVALID_KEY")
            path=urllib.parse.quote(b,safe="")+"/"+urllib.parse.quote(p,safe="/")
            code,data,headers=request(SOURCE+"/storage/v1/object/authenticated/"+path,source_headers)
            if code!=200 or not data:raise RuntimeError("SOURCE_HTTP_"+str(code))
            content_type=headers.get("Content-Type","application/octet-stream").split(";")[0]
            key=CF+"/r2/buckets/"+BUCKET+"/objects/"+path
            digest=hashlib.sha256(data).hexdigest()
            code,existing,_=request(key,cf_headers)
            if code!=200 or hashlib.sha256(existing).hexdigest()!=digest:
                code,_,_=request(key,{**cf_headers,"Content-Type":content_type},"PUT",data)
                if code not in (200,201):raise RuntimeError("R2_PUT_HTTP_"+str(code))
            code,back,_=request(key,cf_headers)
            if code!=200 or hashlib.sha256(back).hexdigest()!=digest:raise RuntimeError("R2_VERIFY")
            query("UPDATE _playza_migration_storage_objects SET source_sha256=?,verified_bytes=?,verified_content_type=?,verified_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?",[digest,len(data),content_type,oid])
            return (True,len(data),"")
        except Exception as e:
            safe=str(e) if str(e) in ("INVALID_KEY","R2_VERIFY","D1_QUERY","PAYLOAD_LIMIT") or str(e).startswith(("SOURCE_HTTP_","R2_PUT_HTTP_","D1_HTTP_")) else "UNSPECIFIED"
            if retry==0 and (safe.endswith("_429") or safe.endswith("_0") or safe.endswith("_503") or safe=="R2_VERIFY"):
                time.sleep(8);continue
            return (False,0,safe)
    return (False,0,"RETRIES_EXHAUSTED")
copied=failed=total=0
with concurrent.futures.ThreadPoolExecutor(max_workers=5) as pool:
    for success,size,error in pool.map(transfer,objects):
        if success:
            copied+=1;total+=size
            if copied%25==0:print("New objects byte-verified:",copied,flush=True)
        else:
            failed+=1
            if failed<=3:print("Object transfer error:",error,flush=True)
print(json.dumps({"copied_verified":copied,"failed":failed,"bytes":total}),flush=True)
sys.exit(0 if failed==0 else 1)
