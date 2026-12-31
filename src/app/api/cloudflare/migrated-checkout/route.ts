import {NextRequest,NextResponse} from 'next/server';
import {applicationPreviewEnabled} from '@/lib/cloudflare/application-mode';
import {MIGRATED_AUTH_COOKIE,migratedAuthFetch} from '@/lib/cloudflare/migrated-auth';
import {runtimeCheckoutUrl,runtimePaymentConfig} from '@/lib/cloudflare/checkout.mjs';
import {requireSameOrigin,runtimeFailure,RuntimeError} from '@/lib/cloudflare/server';
import {readJson} from '../../../../../cloudflare/runtime/security.mjs';

export const runtime='nodejs';
export async function POST(request:NextRequest){
 try{
  if(!applicationPreviewEnabled())throw new RuntimeError(404,'NOT_FOUND');
  requireSameOrigin(request);
  const token=request.cookies.get(MIGRATED_AUTH_COOKIE)?.value;
  if(!token)throw new RuntimeError(401,'NOT_AUTHENTICATED');
  let config;try{config=runtimePaymentConfig();}catch{throw new RuntimeError(503,'TEST_PAYMENTS_NOT_CONFIGURED');}
  const response=await migratedAuthFetch('/account/checkout',{method:'POST',token,body:await readJson(request)});
  const order=await response.json();
  if(!response.ok)return NextResponse.json(order,{status:response.status,headers:{'cache-control':'no-store'}});
  const url=new URL(runtimeCheckoutUrl(order,new URL(request.url).origin,config));
  url.searchParams.set('serverWebhook',new URL('/api/cloudflare/migrated-payments/webhook',request.url).toString());
  return NextResponse.json({url:url.toString(),orderId:order.id},{headers:{'cache-control':'no-store'}});
 }catch(error){return runtimeFailure(error);}
}
