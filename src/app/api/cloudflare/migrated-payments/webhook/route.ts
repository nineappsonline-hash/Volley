import {NextResponse} from 'next/server';
import {applicationPreviewEnabled} from '@/lib/cloudflare/application-mode';
import {migratedAuthFetch} from '@/lib/cloudflare/migrated-auth';
import {runtimePaymentConfig} from '@/lib/cloudflare/checkout.mjs';
import {verifyKashierSignature} from '@/lib/payments/kashier';
import {runtimeFailure,RuntimeError} from '@/lib/cloudflare/server';
import {readJson} from '../../../../../../cloudflare/runtime/security.mjs';
export const runtime='nodejs';
export async function POST(request:Request){
 try{
  if(!applicationPreviewEnabled())throw new RuntimeError(404,'NOT_FOUND');
  let config;try{config=runtimePaymentConfig();}catch{throw new RuntimeError(503,'TEST_PAYMENTS_NOT_CONFIGURED');}
  const event=await readJson(request),data=event.data;
  if(!data||typeof data!=='object'||!verifyKashierSignature(data,request.headers.get('x-kashier-signature'),config.apiKey))
   throw new RuntimeError(401,'INVALID_SIGNATURE');
  const accepted=['pay','capture'].includes(String(event.event).toLowerCase()) &&
   /^(SUCCESS|PAID|CAPTURED)$/i.test(String(data.status)) &&
   String(data.method).toLowerCase()==='card' &&
   /^(00|0|APPROVED)$/.test(String(data.transactionResponseCode));
  if(!accepted)return NextResponse.json({accepted:true},{headers:{'cache-control':'no-store'}});
  const response=await migratedAuthFetch('/internal/payments/settle',{method:'POST',
   body:{orderId:data.merchantOrderId,transactionId:data.transactionId,amount:data.amount,currency:data.currency,mode:'test'}});
  return NextResponse.json(await response.json(),{status:response.status,headers:{'cache-control':'no-store'}});
 }catch(error){return runtimeFailure(error);}
}
