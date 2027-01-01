import { createHmac } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { NextRequest,NextResponse } from 'next/server';
import { applicationPreviewEnabled } from '@/lib/cloudflare/application-mode';
import { MIGRATED_AUTH_COOKIE,migratedAuthCall } from '@/lib/cloudflare/migrated-auth';
import { requireSameOrigin,runtimeFailure,RuntimeError } from '@/lib/cloudflare/server';
import {courtDraft} from '@/lib/cloudflare/court-draft';
import { readJson } from '../../../../../cloudflare/runtime/security.mjs';

export const runtime='nodejs';
export async function POST(request:NextRequest) {
 try {
  if(!applicationPreviewEnabled())throw new RuntimeError(404,'NOT_FOUND');
  requireSameOrigin(request);
  const input=await readJson(request,256*1024);
  if(typeof input.password!=='string'||input.password.length<8||Buffer.byteLength(input.password)>72)
    throw new RuntimeError(400,'INVALID_SIGNUP');
  const ip=request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()||'unknown';
  const key=process.env.PLAYZA_MIGRATED_AUTH_SERVICE_KEY;
  if(!key||key.length<32)throw new RuntimeError(503,'RUNTIME_NOT_CONFIGURED');
  const ipHash=createHmac('sha256',key).update(ip).digest('hex');
  const passwordHash=await bcrypt.hash(input.password,12);
  const result=await migratedAuthCall('/internal/auth/register',{...input,password:undefined,passwordHash,ipHash,draftHash:input.ownerMode===true||input.academyMode===true?courtDraft(request).hash:null}) as {
   token:string;user:{id:string};profile:unknown
  };
  const response=NextResponse.json({user:result.user,profile:result.profile},{headers:{'cache-control':'no-store'}});
  response.cookies.set(MIGRATED_AUTH_COOKIE,result.token,{httpOnly:true,secure:true,sameSite:'lax',path:'/',maxAge:400*86400});
  return response;
 }catch(error){return runtimeFailure(error);}
}
