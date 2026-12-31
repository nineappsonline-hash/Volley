import { applicationPreviewEnabled } from '@/lib/cloudflare/application-mode';
import { authDestination } from '@/lib/auth-redirect';
import { NextRequest,NextResponse } from 'next/server';
import { MIGRATED_AUTH_COOKIE,MIGRATED_GOOGLE_STATE_COOKIE,migratedAuthEnabled,migratedAuthCall } from '@/lib/cloudflare/migrated-auth';
import { RuntimeError,runtimeFailure } from '@/lib/cloudflare/server';
import { googleConfig,readGoogleState,exchangeGoogleCode } from '@/lib/cloudflare/google.mjs';
export const runtime='nodejs';
export async function GET(request:NextRequest){let response:NextResponse;try{
 if(!migratedAuthEnabled())throw new RuntimeError(404,'NOT_FOUND');
 let config;try{config=googleConfig(request.nextUrl.origin);config.redirectURI=new URL('/api/cloudflare/migrated-google/callback',request.url).toString();const secret=process.env.PLAYZA_MIGRATED_AUTH_SERVICE_KEY;if(!secret||secret.length<32)throw new Error();config.stateSecret=secret;}catch{throw new RuntimeError(503,'GOOGLE_NOT_CONFIGURED');}
 const state=readGoogleState(request.cookies.get(MIGRATED_GOOGLE_STATE_COOKIE)?.value,request.nextUrl.searchParams.get('state'),config.stateSecret),code=request.nextUrl.searchParams.get('code');
 if(!state||!code||code.length>4096||request.nextUrl.searchParams.has('error'))throw new RuntimeError(401,'GOOGLE_FLOW_EXPIRED');
 let identity;try{identity=await exchangeGoogleCode(code,state,config);}catch(error){
  const safeCodes=new Set(['GOOGLE_TOKEN_INVALID_CLIENT','GOOGLE_TOKEN_INVALID_GRANT','GOOGLE_TOKEN_UNAUTHORIZED_CLIENT','GOOGLE_TOKEN_REDIRECT_MISMATCH','GOOGLE_TOKEN_INVALID_REQUEST','GOOGLE_TOKEN_EXCHANGE_FAILED','GOOGLE_ID_TOKEN_MISSING','GOOGLE_ID_TOKEN_NONCE_INVALID','GOOGLE_ID_TOKEN_CLAIMS_INVALID','GOOGLE_ID_TOKEN_KEYS_UNAVAILABLE','GOOGLE_ID_TOKEN_VERIFY_FAILED']);
  const code=error instanceof Error&&safeCodes.has(error.message)?error.message:'GOOGLE_VERIFICATION_FAILED';
  // QA-specific failure category only; never disclose the raw provider error or URL.
  if(process.env.PLAYZA_QA_WEB==='true')throw new RuntimeError(401,code);
  throw new RuntimeError(401,'GOOGLE_VERIFICATION_FAILED');
 }
 const result=await migratedAuthCall('/internal/auth/google-session',identity);
 response=NextResponse.redirect(new URL(applicationPreviewEnabled()?'/auth/continue?next='+encodeURIComponent(authDestination(state.next)):'/auth-preview',request.url));response.headers.set('cache-control','no-store');response.cookies.set(MIGRATED_AUTH_COOKIE,result.token,{httpOnly:true,secure:true,sameSite:'lax',path:'/',maxAge:400*86400});
}catch(error){response=runtimeFailure(error);}
 response.cookies.set(MIGRATED_GOOGLE_STATE_COOKIE,'',{httpOnly:true,secure:true,sameSite:'lax',path:'/',maxAge:0});return response;
}
