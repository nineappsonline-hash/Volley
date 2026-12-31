import {createHash} from 'node:crypto';
import bcrypt from 'bcryptjs';
import {NextRequest,NextResponse} from 'next/server';
import {applicationPreviewEnabled} from '@/lib/cloudflare/application-mode';
import {migratedAuthCall,MIGRATED_AUTH_COOKIE} from '@/lib/cloudflare/migrated-auth';
import {requireSameOrigin,runtimeFailure,RuntimeError} from '@/lib/cloudflare/server';
import {readJson} from '../../../../../../cloudflare/runtime/security.mjs';
export const runtime='nodejs';
export async function POST(request:NextRequest){
 try{
  if(!applicationPreviewEnabled())throw new RuntimeError(404,'NOT_FOUND');
  requireSameOrigin(request);
  const input=await readJson(request);
  if(typeof input.token!=='string'||!/^[0-9a-f]{64}$/.test(input.token)||
     typeof input.password!=='string'||input.password.length<8||Buffer.byteLength(input.password)>72)
    throw new RuntimeError(400,'INVALID_RESET');
  const tokenHash=createHash('sha256').update(input.token).digest('hex');
  const passwordHash=await bcrypt.hash(input.password,12);
  await migratedAuthCall('/internal/auth/reset-confirm',{tokenHash,passwordHash});
  const result=NextResponse.json({ok:true},{headers:{'cache-control':'no-store'}});
  result.cookies.set(MIGRATED_AUTH_COOKIE,'',{httpOnly:true,secure:true,sameSite:'lax',path:'/',maxAge:0});
  return result;
 }catch(error){return runtimeFailure(error);}
}
