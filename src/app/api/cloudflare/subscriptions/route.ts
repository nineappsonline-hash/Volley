import {NextRequest,NextResponse} from 'next/server';
import {applicationPreviewEnabled} from '@/lib/cloudflare/application-mode';
import {MIGRATED_AUTH_COOKIE,migratedAuthFetch} from '@/lib/cloudflare/migrated-auth';
import {RuntimeError,runtimeFailure,requireSameOrigin} from '@/lib/cloudflare/server';
import {readJson,boundedBytes} from '../../../../../cloudflare/runtime/security.mjs';
export const runtime='nodejs';
export const dynamic='force-dynamic';
async function handle(request:NextRequest){try{
 if(!applicationPreviewEnabled())throw new RuntimeError(404,'NOT_FOUND');
 const token=request.cookies.get(MIGRATED_AUTH_COOKIE)?.value;if(!token)throw new RuntimeError(401,'NOT_AUTHENTICATED');
 if(request.method!=='GET')requireSameOrigin(request);
 const id=request.nextUrl.searchParams.get('receipt');
 const body=request.method==='POST'?await readJson(request):id?{action:'receipt',subscriptionId:id}: request.nextUrl.searchParams.get('availability')==='1'?{action:'availability'}:{action:'list',offset:Number(request.nextUrl.searchParams.get('offset')??0)};
 const r=await migratedAuthFetch('/account/platform-subscriptions',request.method==='PUT'?{method:'PUT',token,binary:await boundedBytes(request,5*1024*1024),contentType:request.headers.get('content-type')??''}:{method:'POST',token,body});
 const headers=new Headers({'cache-control':'private, no-store','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'",'referrer-policy':'no-referrer'});
 for(const h of ['content-type','content-disposition'])if(r.headers.has(h))headers.set(h,r.headers.get(h)!);
 return new NextResponse(r.body,{status:r.status,headers});
}catch(e){return runtimeFailure(e);}}
export const GET=handle;
export const POST=handle;
export const PUT=handle;
