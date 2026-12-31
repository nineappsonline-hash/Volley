import {createHmac} from 'node:crypto';
import {NextRequest,NextResponse} from 'next/server';
import {applicationPreviewEnabled} from '@/lib/cloudflare/application-mode';
import {migratedAuthCall} from '@/lib/cloudflare/migrated-auth';
import {requireSameOrigin,runtimeFailure,RuntimeError} from '@/lib/cloudflare/server';
import {readJson} from '../../../../../cloudflare/runtime/security.mjs';
export const runtime='nodejs';
export async function POST(request:NextRequest){
 try{
  if(!applicationPreviewEnabled())throw new RuntimeError(404,'NOT_FOUND');
  requireSameOrigin(request);
  const secret=process.env.PLAYZA_MIGRATED_AUTH_SERVICE_KEY;
  if(!secret)throw new RuntimeError(503,'EMAIL_NOT_CONFIGURED');
  const input=await readJson(request);
  if(typeof input.email!=='string'||input.email.length>254)throw new RuntimeError(400,'INVALID_RESET');
  const ip=request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()||'unknown';
  const ipHash=createHmac('sha256',secret).update(ip).digest('hex');
  await migratedAuthCall('/internal/auth/reset-send',{email:input.email,ipHash});
  return NextResponse.json({ok:true},{headers:{'cache-control':'no-store'}});
 }catch(error){return runtimeFailure(error);}
}
