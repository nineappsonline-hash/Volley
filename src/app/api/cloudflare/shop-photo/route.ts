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
 let r:Response;
 if(request.method==='PUT'){
  requireSameOrigin(request);if(!token)throw new RuntimeError(401,'NOT_AUTHENTICATED');
  const id=request.nextUrl.searchParams.get('productId')??'';
  r=await migratedAuthFetch('/account/shop-photo',{method:'PUT',token,query:'?productId='+encodeURIComponent(id),binary:await boundedBytes(request,8*1024*1024),contentType:request.headers.get('content-type')??''});
 }else{
  const body={id:request.nextUrl.searchParams.get('id'),variantId:request.nextUrl.searchParams.get('variantId'),index:request.nextUrl.searchParams.get('index')};
  // Attempt public product photo first. Only an authorized staff member can
  // retrieve a draft photo or an exact legacy variant photo.
  r=await migratedAuthFetch('/public/shop-photo',{method:'POST',body});
  if(!r.ok&&token)r=await migratedAuthFetch('/account/shop-photo',{method:'POST',token,body});
 }
 const headers=new Headers({'cache-control':'private, no-store','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'",'referrer-policy':'no-referrer'});
 if(r.headers.has('content-type'))headers.set('content-type',r.headers.get('content-type')!);
 return new NextResponse(r.body,{status:r.status,headers});
}catch(error){return runtimeFailure(error);}}
export const GET=handle;export const PUT=handle;
