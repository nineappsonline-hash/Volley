import { NextResponse,type NextRequest } from 'next/server';
import { runtimeCall,runtimeEnabled,RuntimeError,runtimeFailure,setRuntimeCookie } from '@/lib/cloudflare/server';
import { GOOGLE_STATE_COOKIE,googleConfig,readGoogleState,exchangeGoogleCode } from '@/lib/cloudflare/google.mjs';
export const runtime='nodejs';
export async function GET(request:NextRequest){
  let response:NextResponse;
  try{
    if(!runtimeEnabled())throw new RuntimeError(404,'NOT_FOUND');
    let config;try{config=googleConfig(request.nextUrl.origin);}catch{throw new RuntimeError(503,'GOOGLE_NOT_CONFIGURED');}
    const code=request.nextUrl.searchParams.get('code'),state=readGoogleState(request.cookies.get(GOOGLE_STATE_COOKIE)?.value,request.nextUrl.searchParams.get('state'),config.stateSecret);
    if(!code||code.length>4096||!state||request.nextUrl.searchParams.has('error'))throw new RuntimeError(401,'GOOGLE_FLOW_EXPIRED');
    let identity;try{identity=await exchangeGoogleCode(code,state,config);}catch{throw new RuntimeError(401,'GOOGLE_VERIFICATION_FAILED');}
    const session=await runtimeCall<{token:string}>('/internal/auth/google-session',identity);
    response=NextResponse.redirect(new URL('/migration-preview',request.url));setRuntimeCookie(response,session.token);response.headers.set('cache-control','no-store');
  }catch(error){response=runtimeFailure(error);}
  response.cookies.set(GOOGLE_STATE_COOKIE,'',{httpOnly:true,secure:true,sameSite:'lax',path:'/',maxAge:0});
  return response;
}
