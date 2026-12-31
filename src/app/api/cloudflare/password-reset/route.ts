import {randomBytes,createHash,createHmac} from 'node:crypto';
import {Resend} from 'resend';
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
  const apiKey=process.env.RESEND_API_KEY,from=process.env.PLAYZA_RESET_FROM_EMAIL,secret=process.env.PLAYZA_MIGRATED_AUTH_SERVICE_KEY;
  if(!apiKey||!from||!secret)throw new RuntimeError(503,'EMAIL_NOT_CONFIGURED');
  const input=await readJson(request);
  if(typeof input.email!=='string'||input.email.length>254)throw new RuntimeError(400,'INVALID_RESET');
  const ip=request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()||'unknown';
  const ipHash=createHmac('sha256',secret).update(ip).digest('hex');
  const token=randomBytes(32).toString('hex'),tokenHash=createHash('sha256').update(token).digest('hex');
  const result=await migratedAuthCall('/internal/auth/reset-request',{email:input.email,ipHash,tokenHash}) as {deliver:boolean;recipient?:string};
  if(result.deliver&&result.recipient){
   const url=new URL('/cloudflare/reset-password',request.url);url.searchParams.set('token',token);
   const resend=new Resend(apiKey);
   const delivery=await resend.emails.send({from,to:result.recipient,subject:'Reset your Playza password',
    text:'Use this one-time link to change your Playza password. It expires after 20 minutes:\n'+url.toString()});
   if(delivery.error)throw new RuntimeError(503,'EMAIL_DELIVERY_FAILED');
  }
  return NextResponse.json({ok:true},{headers:{'cache-control':'no-store'}});
 }catch(error){return runtimeFailure(error);}
}
