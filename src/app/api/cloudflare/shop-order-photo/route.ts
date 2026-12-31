import {NextRequest,NextResponse} from 'next/server';
import {applicationPreviewEnabled} from '@/lib/cloudflare/application-mode';
import {MIGRATED_AUTH_COOKIE,migratedAuthFetch} from '@/lib/cloudflare/migrated-auth';
import {RuntimeError,runtimeFailure} from '@/lib/cloudflare/server';
import {guestToken,guestHash} from '@/lib/shop-guest';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(request:NextRequest){try{
 if(!applicationPreviewEnabled())throw new RuntimeError(404,'NOT_FOUND');
 const token=request.cookies.get(MIGRATED_AUTH_COOKIE)?.value,useGuest=request.nextUrl.searchParams.get('guest')==='1',admin=request.nextUrl.searchParams.get('admin')==='1';
 const g=guestToken(request);if((useGuest&&!g)||(!useGuest&&!token))throw new RuntimeError(404,'NOT_FOUND');
 const r=await migratedAuthFetch(useGuest?'/guest/shop':'/account/shop',{method:'POST',token:useGuest?undefined:token,body:{action:'order-photo',orderId:request.nextUrl.searchParams.get('orderId'),admin,...(useGuest?{guestHash:guestHash(g!)}:{})}});
 const headers=new Headers({'cache-control':'private, no-store','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'",'referrer-policy':'no-referrer'});
 if(r.headers.has('content-type'))headers.set('content-type',r.headers.get('content-type')!);
 return new NextResponse(r.body,{status:r.status,headers});
}catch(error){return runtimeFailure(error);}}
