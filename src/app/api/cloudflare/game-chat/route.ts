import {NextRequest,NextResponse} from 'next/server';
import {nativeMatchEnabled} from '@/lib/cloudflare/application-mode';
import {MIGRATED_AUTH_COOKIE,migratedAuthFetch} from '@/lib/cloudflare/migrated-auth';
import {RuntimeError,runtimeFailure,requireSameOrigin} from '@/lib/cloudflare/server';
import {boundedBytes,readJson} from '../../../../../cloudflare/runtime/security.mjs';
export const runtime='nodejs';
export const dynamic='force-dynamic';
async function handle(request:NextRequest){try{
 if(!nativeMatchEnabled())throw new RuntimeError(404,'NOT_FOUND');
 const token=request.cookies.get(MIGRATED_AUTH_COOKIE)?.value;if(!token)throw new RuntimeError(401,'NOT_AUTHENTICATED');
 if(request.method!=='GET')requireSameOrigin(request);
 const response=await migratedAuthFetch('/account/game-chat',request.method==='PUT'?{
  method:'PUT',token,binary:await boundedBytes(request,5*1024*1024+16384),contentType:request.headers.get('content-type')??undefined
 }:{method:'POST',token,body:request.method==='GET'?{action:'photo',gameId:request.nextUrl.searchParams.get('gameId'),id:request.nextUrl.searchParams.get('id')}:await readJson(request)});
 const headers=new Headers({'cache-control':'private, no-store','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'",'referrer-policy':'no-referrer'});
 if(response.headers.has('content-type'))headers.set('content-type',response.headers.get('content-type')!);
 return new NextResponse(response.body,{status:response.status,headers});
}catch(error){return runtimeFailure(error);}}
export const PUT=handle;export const POST=handle;export const GET=handle;
