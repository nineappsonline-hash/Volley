"""Read-only audit: no sensitive source rows, credential values, or paths in logs."""
import os, sys
from urllib.parse import urlparse, quote
import requests, psycopg
PROJECT = 'hunnsvaodzptrvvdnrva'
ACCOUNT = '2fda69f448335e2fec6e419396108206'
D1 = '51c1d4b2-fa8e-4907-8edb-f0303dc86fd9'
BUCKET = 'playza-native-private'
def main():
    creds={n:os.environ.get(n) for n in ('SOURCE_DB','SOURCE_SERVICE','CF_TOKEN')}
    if not all(creds.values()):
        print('Missing configured credentials:', ', '.join(n for n,v in creds.items() if not v));return False
    u=urlparse(creds['SOURCE_DB'])
    if PROJECT not in (u.username or '') and PROJECT not in (u.hostname or ''):
        print('Source project mismatch');return False
    if not (u.hostname or '').endswith(('.supabase.co','.supabase.com')) or u.scheme not in ('postgres','postgresql'):
        print('Source URL rejected');return False
    try:
        with psycopg.connect(creds['SOURCE_DB'],connect_timeout=10,sslmode='require') as db:
            db.execute('SET TRANSACTION READ ONLY')
            counts=db.execute("SELECT (SELECT count(*) FROM auth.users),(SELECT count(*) FROM public.friendly_games),(SELECT count(*) FROM public.friendly_game_participants)").fetchone()
            file=db.execute("SELECT bucket_id,name FROM storage.objects WHERE bucket_id='game-fee-receipts' ORDER BY created_at DESC LIMIT 1").fetchone()
            print('Source aggregate account/game/participant count:',*counts)
        if not file:
            print('No source receipt fixture');return False
        with requests.get('https://'+PROJECT+'.supabase.co/storage/v1/object/authenticated/'+quote(file[0],safe='')+'/'+quote(file[1],safe='/'),headers={'Authorization':'Bearer '+creds['SOURCE_SERVICE'],'apikey':creds['SOURCE_SERVICE']},timeout=20,stream=True) as f:
            print('Source storage',f.status_code)
            if f.status_code!=200:return False
        base='https://api.cloudflare.com/client/v4/accounts/'+ACCOUNT
        h={'Authorization':'Bearer '+creds['CF_TOKEN']}
        status=[]
        for name,path in [('D1','/d1/database/'+D1),('R2','/r2/buckets/'+BUCKET)]:
            with requests.get(base+path,headers=h,timeout=15) as r:
                print(name,r.status_code);status.append(r.ok)
        return all(status)
    except Exception as e:
        print('Audit failed:',type(e).__name__);return False
if __name__=='__main__':sys.exit(0 if main() else 1)
