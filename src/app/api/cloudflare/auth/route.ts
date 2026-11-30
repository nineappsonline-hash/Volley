import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { passwordLogin } from '@/lib/cloudflare/password-login.mjs';
import { requireSameOrigin,runtimeCall,runtimeEnabled,runtimeFailure,RuntimeError,setRuntimeCookie } from '@/lib/cloudflare/server';
import { readJson } from '../../../../../cloudflare/runtime/security.mjs';

export const runtime='nodejs';
export async function POST(request:Request) {
  try {
    if(!runtimeEnabled())throw new RuntimeError(404,'NOT_FOUND');
    requireSameOrigin(request);
    const input=await readJson(request);
    const ip=(request.headers.get('x-forwarded-for')??'unavailable').slice(0,200);
    const ipHash=createHash('sha256').update(ip).digest('hex');
    const result=await passwordLogin({...input,ipHash},(path:string,body:unknown)=>runtimeCall(path,body));
    if(result.error)return NextResponse.json({error:result.error},{status:result.status,headers:{'cache-control':'no-store'}});
    const response=NextResponse.json({user:result.session.user},{headers:{'cache-control':'no-store'}});
    setRuntimeCookie(response,result.session.token);
    return response;
  } catch(error){return runtimeFailure(error);}
}
