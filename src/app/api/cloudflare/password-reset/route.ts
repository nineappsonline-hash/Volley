import {randomBytes,createHash,createHmac} from 'node:crypto';
import {Resend} from 'resend';
import {NextRequest,NextResponse} from 'next/server';
import {applicationPreviewEnabled} from '@/lib/cloudflare/application-mode';
import {migratedAuthCall} from '@/lib/cloudflare/migrated-auth';
import {requireSameOrigin,runtimeFailure,RuntimeError} from '@/lib/cloudflare/server';
import {resetEmailConfig,resetEmailMessage} from '@/lib/cloudflare/password-reset-email.mjs';
import {readJson} from '../../../../../cloudflare/runtime/security.mjs';
export const runtime='nodejs';
export async function POST(request:NextRequest){
 try{
  if(!applicationPreviewEnabled())throw new RuntimeError(404,'NOT_FOUND');
  requireSameOrigin(request);
  const secret=process.env.PLAYZA_MIGRATED_AUTH_SERVICE_KEY;
  if(!secret)throw new RuntimeError(503,'EMAIL_NOT_CONFIGURED');
  let config;try{config=resetEmailConfig()}catch{throw new RuntimeError(503,'EMAIL_NOT_CONFIGURED');}
  const input=await readJson(request);
  if(typeof input.email!=='string'||input.email.length>254)throw new RuntimeError(400,'INVALID_RESET');
  const ip=request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()||'unknown';
  const ipHash=createHmac('sha256',secret).update(ip).digest('hex');
  const token=randomBytes(32).toString('hex'),tokenHash=createHash('sha256').update(token).digest('hex');
  const result=await migratedAuthCall('/internal/auth/reset-request',{email:input.email,ipHash,tokenHash}) as {deliver:boolean;recipient?:string};
  if(result.deliver&&result.recipient){
   // Keep the public response generic even if a particular delivery is rejected;
   // log a non-sensitive error code for operational monitoring.
   try{
    const resend=new Resend(config.key);
    const delivery=await resend.emails.send({from:config.sender,to:result.recipient,...resetEmailMessage(config.origin,token)});
    if(delivery.error)console.warn('[playza-reset] delivery rejected',delivery.error.name);
   }catch{console.warn('[playza-reset] delivery unavailable');}

  }
  return NextResponse.json({ok:true},{headers:{'cache-control':'no-store'}});
 }catch(error){return runtimeFailure(error);}
}
