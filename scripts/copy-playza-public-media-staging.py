"""Copy known public Playza images into private staged R2 and verify exact bytes."""
import concurrent.futures,hashlib,json,os,re,sys,urllib.error,urllib.parse,urllib.request
CF="https://api.cloudflare.com/client/v4/accounts/2fda69f448335e2fec6e419396108206"
DB="7119fd56-1d36-4e38-8aef-3cca357c0d80"; BUCKET="playza-native-private"; MAX=12*1024*1024
def request(url,headers=None,method="GET",data=None):
 try:
  with urllib.request.urlopen(urllib.request.Request(url,headers=headers or {},method=method,data=data),timeout=80) as res:
   b=res.read(MAX+1)
   if len(b)>MAX:raise RuntimeError("PAYLOAD_LIMIT")
   return res.status,b
 except urllib.error.HTTPError as e:return e.code,b""
 except (urllib.error.URLError,TimeoutError):return 0,b""
token=None
for k in [os.environ.get("PLAYZA_CLOUDFLARE_API_TOKEN"),os.environ.get("CLOUDFLARE_API_TOKEN")]:
 if k and request(CF+"/r2/buckets/"+BUCKET,{"Authorization":"Bearer "+k})[0]==200:token=k;break
if not token: print("BLOCKED: target R2 permission missing");sys.exit(2)
HEAD={"Authorization":"Bearer "+token}
def query(sql,params=[]):
 status,b=request(CF+"/d1/database/"+DB+"/query",{**HEAD,"Content-Type":"application/json"},"POST",json.dumps({"sql":sql,"params":params}).encode())
 if status!=200:raise RuntimeError("D1_HTTP_"+str(status))
 r=json.loads(b)
 if not r.get("success"):raise RuntimeError("D1_QUERY")
 return r["result"][0]["results"]
rows=query("SELECT source_url,source_project,bucket_id,object_name,r2_key,sha256,bytes,content_type FROM _playza_migration_public_media WHERE verified_at IS NULL")
def copy(x):
 try:
  url=x["source_url"];p=urllib.parse.urlsplit(url)
  if p.scheme!="https" or p.netloc!="jqysnlkykznwdonicwsm.supabase.co" or not p.path.startswith("/storage/v1/object/public/"+x["bucket_id"]+"/") or x["bucket_id"] not in ("venue-photos","academy-media","shop-images"):raise RuntimeError("URL_SCOPE")
  if x["r2_key"]!="public-media/"+x["source_project"]+"/"+x["bucket_id"]+"/"+x["object_name"]:raise RuntimeError("R2_KEY_SCOPE")
  code,b=request(url)
  if code!=200 or len(b)!=x["bytes"] or hashlib.sha256(b).hexdigest()!=x["sha256"]:raise RuntimeError("SOURCE_CHANGED_OR_UNAVAILABLE")
  dest=CF+"/r2/buckets/"+BUCKET+"/objects/"+urllib.parse.quote(x["r2_key"],safe="/")
  code,_=request(dest,{**HEAD,"Content-Type":x["content_type"]},"PUT",b)
  if code not in (200,201):raise RuntimeError("UPLOAD_HTTP_"+str(code))
  code,back=request(dest,HEAD)
  if code!=200 or hashlib.sha256(back).hexdigest()!=x["sha256"]:raise RuntimeError("R2_VERIFY")
  query("UPDATE _playza_migration_public_media SET verified_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE source_url=? AND sha256=?",[url,x["sha256"]])
  return (True,len(b),"")
 except Exception as e:return (False,0,str(e) if str(e).startswith(("SOURCE_CHANGED","UPLOAD_HTTP_","D1_HTTP_","R2_VERIFY","URL_SCOPE","R2_KEY_SCOPE")) else "UNSPECIFIED")
with concurrent.futures.ThreadPoolExecutor(max_workers=3) as ex:r=list(ex.map(copy,rows))
print(json.dumps({"verified":sum(v[0] for v in r),"failed":sum(not v[0] for v in r),"bytes":sum(v[1] for v in r),"errors":sorted(set(v[2] for v in r if not v[0]))}))
sys.exit(0 if all(v[0] for v in r) else 1)
