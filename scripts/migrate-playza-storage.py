"""Transfer Supabase Storage objects to private Cloudflare R2 using server-side credentials.

Requires GitHub Actions secrets: SUPABASE_DATABASE_URL, SUPABASE_URL,
SUPABASE_SERVICE_ROLE_KEY, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY.
R2 bucket is private. Existing files retain their key under '<bucket>/<path>'.
Do not expose logs or artifacts with any personal file paths.
"""
from __future__ import annotations
import hashlib
import os
import sys
from urllib.parse import quote
import requests
import psycopg
import boto3

EXPECTED_ACCOUNT="c1b4b0654b7ff48e96d3409b95d21d25"
DEST_BUCKET="playza-migration-private"
SOURCE_BUCKETS={"academy-media","avatars","game-fee-receipts","session-photos","shop-images","subscription-receipts","training-media","venue-photos"}

def main():
    needed=("SUPABASE_DATABASE_URL","SUPABASE_URL","SUPABASE_SERVICE_ROLE_KEY","R2_ACCESS_KEY_ID","R2_SECRET_ACCESS_KEY")
    if any(not os.environ.get(k) for k in needed):
        raise RuntimeError("Required transfer credentials are missing from GitHub Secrets")
    source_url=os.environ["SUPABASE_URL"].rstrip("/")
    if source_url != "https://uhmcrsplprswkfbguguz.supabase.co":
        raise RuntimeError("Wrong source Supabase project")
    session=requests.Session()
    session.headers.update({"Authorization":"Bearer "+os.environ["SUPABASE_SERVICE_ROLE_KEY"],
                            "apikey":os.environ["SUPABASE_SERVICE_ROLE_KEY"]})
    r2=boto3.client("s3",region_name="auto",endpoint_url=f"https://{EXPECTED_ACCOUNT}.r2.cloudflarestorage.com",
                    aws_access_key_id=os.environ["R2_ACCESS_KEY_ID"],
                    aws_secret_access_key=os.environ["R2_SECRET_ACCESS_KEY"])
    total=0
    with psycopg.connect(os.environ["SUPABASE_DATABASE_URL"],connect_timeout=15) as conn:
        with conn.transaction():
            conn.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
            with conn.cursor() as cur:
                cur.execute("SELECT bucket_id,name FROM storage.objects ORDER BY bucket_id,name")
                while True:
                    rows=cur.fetchmany(15)
                    if not rows: break
                    for bucket,path in rows:
                        if bucket not in SOURCE_BUCKETS:
                            raise RuntimeError("Unexpected source bucket")
                        url=f"{source_url}/storage/v1/object/authenticated/{quote(bucket,safe='')}/{quote(path,safe='/')}"
                        response=session.get(url,timeout=50)
                        if response.status_code!=200:
                            raise RuntimeError("Supabase returned non-200 while retrieving an object")
                        data=response.content
                        checksum=hashlib.sha256(data).hexdigest()
                        key=f"{bucket}/{path}"
                        r2.put_object(Bucket=DEST_BUCKET,Key=key,Body=data,ContentType=response.headers.get("Content-Type","application/octet-stream"),
                                      Metadata={"source-sha256":checksum})
                        copied=r2.get_object(Bucket=DEST_BUCKET,Key=key)["Body"].read()
                        if hashlib.sha256(copied).hexdigest()!=checksum:
                            raise RuntimeError("Object integrity check failed")
                        total+=1
    print(f"Verified {total} R2 objects against source bytes. R2 bucket remains private.")

if __name__=="__main__":
    try: main()
    except Exception:
        print("Storage transfer did not complete. Check private settings and rerun; sensitive details are suppressed.",file=sys.stderr)
        sys.exit(1)
