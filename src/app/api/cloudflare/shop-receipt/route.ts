import {NextRequest,NextResponse} from 'next/server';
import {applicationPreviewEnabled} from '@/lib/cloudflare/application-mode';
import {MIGRATED_AUTH_COOKIE,migratedAuthFetch} from '@/lib/cloudflare/migrated-auth';
import {RuntimeError,runtimeFailure} from '@/lib/cloudflare/server';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(request:NextRequest){try{
 if(!applicationPreviewEnabled())throw new RuntimeError(404,'NOT_FOUND');
 const token=request.cookies.get(MIGRATED_AUTH_COOKIE)?.value;if(!token)throw new RuntimeError(401,'NOT_AUTHENTICATED');
 const r=await migratedAuthFetch('/account/shop',{method:'POST',token,body:{action:'receipt',orderId:request.nextUrl.searchParams.get('orderId')}});
 const headers=new Headers({'cache-control':'private, no-store','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'",'referrer-policy':'no-referrer'});
 for(const h of ['content-type','content-disposition'])if(r.headers.has(h))headers.set(h,r.headers.get(h)!);
 return new NextResponse(r.body,{status:r.status,headers});
}catch(error){return runtimeFailure(error);}}
