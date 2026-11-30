import { NextResponse } from 'next/server';
import { runtimeEnabled,runtimeFailure,RuntimeError } from '@/lib/cloudflare/server';
import { GOOGLE_STATE_COOKIE,googleAuthorization,googleConfig } from '@/lib/cloudflare/google.mjs';
export const runtime='nodejs';
export async function GET(request:Request){
  try{
    if(!runtimeEnabled())throw new RuntimeError(404,'NOT_FOUND');
    let config;try{config=googleConfig(new URL(request.url).origin);}catch{throw new RuntimeError(503,'GOOGLE_NOT_CONFIGURED');}
    const start=await googleAuthorization(config),response=NextResponse.redirect(start.url);
    response.headers.set('cache-control','no-store');
    response.cookies.set(GOOGLE_STATE_COOKIE,start.cookie,{httpOnly:true,secure:true,sameSite:'lax',path:'/',maxAge:600});
    return response;
  }catch(error){return runtimeFailure(error);}
}
