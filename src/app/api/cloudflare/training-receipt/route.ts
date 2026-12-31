import {NextRequest,NextResponse} from 'next/server';
import {applicationPreviewEnabled} from '@/lib/cloudflare/application-mode';
import {MIGRATED_AUTH_COOKIE,migratedAuthFetch} from '@/lib/cloudflare/migrated-auth';
import {RuntimeError,runtimeFailure} from '@/lib/cloudflare/server';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(request:NextRequest){try{
 if(!applicationPreviewEnabled())throw new RuntimeError(404,'NOT_FOUND');
 const token=request.cookies.get(MIGRATED_AUTH_COOKIE)?.value;if(!token)throw new RuntimeError(401,'NOT_AUTHENTICATED');
 const response=await migratedAuthFetch('/account/academy-member',{method:'POST',token,body:{action:'training-receipt',bookingId:request.nextUrl.searchParams.get('bookingId')}});
 const headers=new Headers({'cache-control':'private, no-store','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'",'referrer-policy':'no-referrer'});
 if(response.headers.has('content-type'))headers.set('content-type',response.headers.get('content-type')!);
 return new NextResponse(response.body,{status:response.status,headers});
}catch(error){return runtimeFailure(error);}}
