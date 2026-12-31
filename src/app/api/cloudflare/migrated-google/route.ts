import { authDestination } from '@/lib/auth-redirect';
import { applicationPreviewEnabled } from '@/lib/cloudflare/application-mode';
import { NextResponse } from 'next/server';
import { migratedAuthEnabled,MIGRATED_GOOGLE_STATE_COOKIE } from '@/lib/cloudflare/migrated-auth';
import { runtimeFailure,RuntimeError } from '@/lib/cloudflare/server';
import { googleAuthorization,googleConfig } from '@/lib/cloudflare/google.mjs';
export const runtime='nodejs';
export async function GET(request:Request){try{
 if(!migratedAuthEnabled())throw new RuntimeError(404,'NOT_FOUND');
 let config;try{config=googleConfig(new URL(request.url).origin);config.redirectURI=new URL('/api/cloudflare/migrated-google/callback',request.url).toString();const secret=process.env.PLAYZA_MIGRATED_AUTH_SERVICE_KEY;if(!secret||secret.length<32)throw new Error();config.stateSecret=secret;}catch{throw new RuntimeError(503,'GOOGLE_NOT_CONFIGURED');}
 const start=await googleAuthorization(config,{next:applicationPreviewEnabled()?authDestination(new URL(request.url).searchParams.get('next')):undefined}),response=NextResponse.redirect(start.url);response.headers.set('cache-control','no-store');response.cookies.set(MIGRATED_GOOGLE_STATE_COOKIE,start.cookie,{httpOnly:true,secure:true,sameSite:'lax',path:'/',maxAge:600});return response;
}catch(error){return runtimeFailure(error);}}
