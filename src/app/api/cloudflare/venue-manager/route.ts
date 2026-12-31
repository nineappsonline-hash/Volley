import {NextRequest,NextResponse} from 'next/server';
import {applicationPreviewEnabled} from '@/lib/cloudflare/application-mode';
import {migratedAuthFetch,MIGRATED_AUTH_COOKIE} from '@/lib/cloudflare/migrated-auth';
import {courtDraft} from '@/lib/cloudflare/court-draft';
import {RuntimeError,runtimeFailure,requireSameOrigin} from '@/lib/cloudflare/server';
import {readJson} from '../../../../../cloudflare/runtime/security.mjs';
export const runtime='nodejs';
async function handle(request:NextRequest){try{
 if(!applicationPreviewEnabled())throw new RuntimeError(404,'NOT_FOUND');
 const token=request.cookies.get(MIGRATED_AUTH_COOKIE)?.value,q=request.nextUrl.searchParams;
 if(request.method==='GET'&&q.get('action')==='pool'){const r=await migratedAuthFetch('/public/venue-pool',{method:'GET'});return NextResponse.json(await r.json(),{status:r.status,headers:{'cache-control':'no-store'}})}
 if(!token)throw new RuntimeError(401,'NOT_AUTHENTICATED');
 if(request.method==='POST')requireSameOrigin(request);
 const body=request.method==='POST'?{...await readJson(request),draftHash:courtDraft(request).hash}:{action:q.get('action'),venueId:q.get('venueId'),slot:q.get('slot'),index:q.has('index')?Number(q.get('index')):undefined};
 const r=await migratedAuthFetch('/account/venue-manager',{method:'POST',token,body});
 return new NextResponse(r.body,{status:r.status,headers:{'content-type':r.headers.get('content-type')??'application/json','cache-control':'private,no-store','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'"}});
}catch(e){return runtimeFailure(e)}}
export const GET=handle;export const POST=handle;
