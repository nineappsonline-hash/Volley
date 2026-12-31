import {NextRequest,NextResponse} from 'next/server';
import {applicationPreviewEnabled} from '@/lib/cloudflare/application-mode';
import {MIGRATED_AUTH_COOKIE,migratedAuthFetch} from '@/lib/cloudflare/migrated-auth';
import {RuntimeError,runtimeFailure,requireSameOrigin} from '@/lib/cloudflare/server';
import {boundedBytes} from '../../../../../cloudflare/runtime/security.mjs';
export const runtime='nodejs';
export const dynamic='force-dynamic';
async function handle(request:NextRequest){try{
 if(!applicationPreviewEnabled())throw new RuntimeError(404,'NOT_FOUND');
 const token=request.cookies.get(MIGRATED_AUTH_COOKIE)?.value;
 let response:Response;
 if(request.method==='PUT'){
  requireSameOrigin(request);if(!token)throw new RuntimeError(401,'NOT_AUTHENTICATED');
  const academyId=request.nextUrl.searchParams.get('academyId')??'';
  response=await migratedAuthFetch('/account/training-media',{method:'PUT',token,query:'?academyId='+encodeURIComponent(academyId),binary:await boundedBytes(request,50*1024*1024),contentType:request.headers.get('content-type')??''});
 }else{
  const body={id:request.nextUrl.searchParams.get('id'),range:request.headers.get('range')};
  response=await migratedAuthFetch(token?'/account/training-media':'/public/training-media',{method:'POST',token,body});
 }
 const headers=new Headers({'cache-control':'private, no-store','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'",'referrer-policy':'no-referrer'});
 for(const h of ['content-type','content-length','content-range','accept-ranges'])if(response.headers.has(h))headers.set(h,response.headers.get(h)!);
 return new NextResponse(response.body,{status:response.status,headers});
}catch(error){return runtimeFailure(error);}}
export const GET=handle;export const PUT=handle;
