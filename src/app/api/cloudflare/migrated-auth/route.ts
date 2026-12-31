import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { passwordLogin } from '@/lib/cloudflare/password-login.mjs';
import { MIGRATED_AUTH_COOKIE,migratedAuthEnabled,migratedAuthFetch,migratedAuthCall } from '@/lib/cloudflare/migrated-auth';
import { requireSameOrigin,runtimeFailure,RuntimeError } from '@/lib/cloudflare/server';
import { readJson } from '../../../../../cloudflare/runtime/security.mjs';
export const runtime='nodejs';
function cookie(response:NextResponse,token:string,maxAge=400*86400){response.cookies.set(MIGRATED_AUTH_COOKIE,token,{httpOnly:true,secure:true,sameSite:'lax',path:'/',maxAge});return response;}
export async function POST(request:NextRequest){try{
  if(!migratedAuthEnabled())throw new RuntimeError(404,'NOT_FOUND');requireSameOrigin(request);
  const input=await readJson(request);
  const ipHash=createHash('sha256').update((request.headers.get('x-forwarded-for')??'unavailable').slice(0,200)).digest('hex');
  const result=await passwordLogin({...input,ipHash},migratedAuthCall);
  if(result.error)return NextResponse.json({error:result.error},{status:result.status,headers:{'cache-control':'no-store'}});
  return cookie(NextResponse.json({user:result.session.user},{headers:{'cache-control':'no-store'}}),result.session.token);
}catch(error){return runtimeFailure(error);}}
async function session(request:NextRequest,logout=false){try{
  if(!migratedAuthEnabled())throw new RuntimeError(404,'NOT_FOUND');if(logout)requireSameOrigin(request);
  const token=request.cookies.get(MIGRATED_AUTH_COOKIE)?.value;if(!token)throw new RuntimeError(401,'NOT_AUTHENTICATED');
  const response=await migratedAuthFetch(logout?'/logout':'/session',{method:logout?'POST':'GET',token,...(logout?{body:{}}:{})});
  const result=NextResponse.json(await response.json(),{status:response.status,headers:{'cache-control':'no-store'}});
  if(response.ok)cookie(result,logout?'':token,logout?0:400*86400);return result;
}catch(error){return runtimeFailure(error);}}
export function GET(request:NextRequest){return session(request);}
export function DELETE(request:NextRequest){return session(request,true);}
