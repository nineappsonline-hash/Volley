import {NextRequest,NextResponse} from 'next/server';
import {applicationPreviewEnabled} from '@/lib/cloudflare/application-mode';
import {MIGRATED_AUTH_COOKIE,migratedAuthFetch} from '@/lib/cloudflare/migrated-auth';
import {RuntimeError,runtimeFailure,requireSameOrigin} from '@/lib/cloudflare/server';
import {boundedBytes} from '../../../../../cloudflare/runtime/security.mjs';
export const runtime='nodejs';
export const dynamic='force-dynamic';
async function handle(request:NextRequest){try{
 if(!applicationPreviewEnabled())throw new RuntimeError(404,'NOT_FOUND');
 const token=request.cookies.get(MIGRATED_AUTH_COOKIE)?.value;if(!token)throw new RuntimeError(401,'NOT_AUTHENTICATED');
 if(request.method==='PUT'){
  requireSameOrigin(request);
  const response=await migratedAuthFetch('/account/avatar',{method:'PUT',token,binary:await boundedBytes(request,5*1024*1024),contentType:request.headers.get('content-type')??undefined});
  return NextResponse.json(await response.json(),{status:response.status,headers:{'cache-control':'no-store','x-content-type-options':'nosniff'}});
 }
 const path=request.nextUrl.searchParams.get('v')??'';
 const response=await migratedAuthFetch('/account/avatar-read',{method:'POST',token,body:{path}});
 const headers=new Headers({'cache-control':'private, no-store','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'",'referrer-policy':'no-referrer'});
 for(const name of ['content-type','content-disposition'])if(response.headers.has(name))headers.set(name,response.headers.get(name)!);
 return new NextResponse(response.body,{status:response.status,headers});
}catch(error){return runtimeFailure(error);}}
export const PUT=handle;export const GET=handle;
