import { NextResponse,type NextRequest } from 'next/server';
import { RUNTIME_COOKIE,RuntimeError,requireSameOrigin,runtimeCall,runtimeEnabled,runtimeFailure } from '@/lib/cloudflare/server';
import { runtimeCheckoutUrl,runtimePaymentConfig } from '@/lib/cloudflare/checkout.mjs';
import { readJson } from '../../../../../cloudflare/runtime/security.mjs';

export const runtime='nodejs';
export async function POST(request:NextRequest) {
  try {
    if(!runtimeEnabled())throw new RuntimeError(404,'NOT_FOUND');
    requireSameOrigin(request);
    const token=request.cookies.get(RUNTIME_COOKIE)?.value;
    if(!token)throw new RuntimeError(401,'NOT_AUTHENTICATED');
    let config;
    try{config=runtimePaymentConfig();}catch{throw new RuntimeError(503,'TEST_PAYMENTS_NOT_CONFIGURED');}
    const order=await runtimeCall('/checkout',await readJson(request),token);
    return NextResponse.json({url:runtimeCheckoutUrl(order,new URL(request.url).origin,config)},{headers:{'cache-control':'no-store'}});
  }catch(error){return runtimeFailure(error);}
}
