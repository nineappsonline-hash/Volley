import {NextRequest,NextResponse} from 'next/server';
import {applicationPreviewEnabled} from '@/lib/cloudflare/application-mode';
import {MIGRATED_AUTH_COOKIE,migratedAuthFetch} from '@/lib/cloudflare/migrated-auth';
import {RuntimeError,runtimeFailure} from '@/lib/cloudflare/server';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(request:NextRequest){try{
 if(!applicationPreviewEnabled())throw new RuntimeError(404,'NOT_FOUND');
 const token=request.cookies.get(MIGRATED_AUTH_COOKIE)?.value;if(!token)throw new RuntimeError(401,'NOT_AUTHENTICATED');
 const response=await migratedAuthFetch('/account/roster',{method:'POST',token,body:{gameId:request.nextUrl.searchParams.get('gameId')}});
 return NextResponse.json(await response.json(),{status:response.status,headers:{'cache-control':'private, no-store','x-content-type-options':'nosniff'}});
}catch(error){return runtimeFailure(error);}}
