import {NextRequest,NextResponse} from 'next/server';
import {applicationPreviewEnabled} from '@/lib/cloudflare/application-mode';
import {MIGRATED_AUTH_COOKIE,migratedAuthFetch} from '@/lib/cloudflare/migrated-auth';
import {RuntimeError,runtimeFailure,requireSameOrigin} from '@/lib/cloudflare/server';
import {boundedBytes,readJson} from '../../../../../cloudflare/runtime/security.mjs';
export const runtime='nodejs';export const dynamic='force-dynamic';
async function handle(request:NextRequest){try{
 if(!applicationPreviewEnabled())throw new RuntimeError(404,'NOT_FOUND');const token=request.cookies.get(MIGRATED_AUTH_COOKIE)?.value;
 const gallery=request.method==='GET'&&request.nextUrl.searchParams.get('slot')==='gallery';
 if(gallery){const params={academyId:request.nextUrl.searchParams.get('academyId'),action:'gallery'};let r=token?await migratedAuthFetch('/account/academy-media',{method:'POST',token,body:params}):null;if(!r?.ok)r=await migratedAuthFetch('/public/academy-gallery',{method:'POST',body:params});return NextResponse.json(await r.json(),{status:r.status,headers:{'cache-control':'private, no-store'}});}
 if(!token)throw new RuntimeError(401,'NOT_AUTHENTICATED');
 if(request.method!=='GET')requireSameOrigin(request);
 const r=await migratedAuthFetch('/account/academy-media',request.method==='PUT'?{method:'PUT',token,binary:await boundedBytes(request,8*1024*1024+16384),contentType:request.headers.get('content-type')??''}:{method:'POST',token,body:request.method==='GET'?{action:'read',academyId:request.nextUrl.searchParams.get('academyId'),slot:request.nextUrl.searchParams.get('slot'),photoId:request.nextUrl.searchParams.get('photoId')}:await readJson(request)});
 const headers=new Headers({'cache-control':'private, no-store','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'",'referrer-policy':'no-referrer'});if(r.headers.has('content-type'))headers.set('content-type',r.headers.get('content-type')!);
 return new NextResponse(r.body,{status:r.status,headers});
}catch(e){return runtimeFailure(e);}}
export const GET=handle;export const PUT=handle;export const POST=handle;
