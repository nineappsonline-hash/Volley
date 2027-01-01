import {NextRequest,NextResponse} from 'next/server';
import {applicationPreviewEnabled} from '@/lib/cloudflare/application-mode';
import {MIGRATED_AUTH_COOKIE,migratedAuthFetch} from '@/lib/cloudflare/migrated-auth';
import {RuntimeError,runtimeFailure,requireSameOrigin} from '@/lib/cloudflare/server';
import {readJson} from '../../../../../cloudflare/runtime/security.mjs';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function POST(request:NextRequest){
 try{
  if(!applicationPreviewEnabled())throw new RuntimeError(404,'NOT_FOUND');
  const token=request.cookies.get(MIGRATED_AUTH_COOKIE)?.value;
  if(!token)throw new RuntimeError(401,'NOT_AUTHENTICATED');
  requireSameOrigin(request);
  const response=await migratedAuthFetch('/account/tournaments-admin',{method:'POST',token,body:await readJson(request)});
  return NextResponse.json(await response.json(),{status:response.status,headers:{'cache-control':'private, no-store'}});
 }catch(error){return runtimeFailure(error)}
}
