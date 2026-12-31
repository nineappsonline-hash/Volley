import 'server-only';
import { NextResponse } from 'next/server';
import { ApiError } from '../../../cloudflare/runtime/security.mjs';

export const RUNTIME_COOKIE='__Host-playza-runtime';
export function runtimeEnabled() {
  return process.env.PLAYZA_RUNTIME_ENABLED==='true' && process.env.VERCEL_ENV!=='production';
}
export class RuntimeError extends Error {
  constructor(public status:number,public code:string){super(code);}
}
export function requireSameOrigin(request:Request) {
  if(request.headers.get('origin')!==new URL(request.url).origin)throw new RuntimeError(403,'ORIGIN_REJECTED');
}
export async function runtimeFetch(path:string,options:{method?:string;body?:unknown;token?:string;binary?:Uint8Array;contentType?:string}={}) {
  if(!runtimeEnabled())throw new RuntimeError(404,'NOT_FOUND');
  const raw=process.env.PLAYZA_RUNTIME_URL,key=process.env.PLAYZA_RUNTIME_SERVICE_KEY;
  if(!raw||!key||!/^[0-9a-f]{64,}$/.test(key))throw new RuntimeError(503,'RUNTIME_NOT_CONFIGURED');
  const base=new URL(raw);
  if(base.protocol!=='https:'||!base.hostname.endsWith('.workers.dev')||base.username||base.password||base.search||base.hash||base.pathname!=='/')throw new RuntimeError(503,'RUNTIME_NOT_CONFIGURED');
  if(!path.startsWith('/')||path.startsWith('//'))throw new RuntimeError(400,'INVALID_PATH');
  try {
    return await fetch(new URL(path,base),{
      method:options.method??'GET',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000),
      headers:{'x-playza-service-key':key,...(options.token?{'x-playza-session':options.token}:{}),
        ...(options.body?{'content-type':'application/json'}:{}),...(options.binary?{'content-type':options.contentType??'application/octet-stream'}:{})},
      ...(options.body?{body:JSON.stringify(options.body)}:{}),
      ...(options.binary?{body:Buffer.from(options.binary)}:{}),
    });
  } catch {throw new RuntimeError(503,'RUNTIME_UNAVAILABLE');}
}
export async function runtimeCall<T=Record<string,unknown>>(path:string,body:unknown,token?:string):Promise<T> {
  const response=await runtimeFetch(path,{method:'POST',body,token});
  const data=await response.json();
  if(!response.ok)throw new RuntimeError(response.status,typeof data?.error==='string'?data.error:'RUNTIME_ERROR');
  return data as T;
}
export function setRuntimeCookie(response:NextResponse,token:string) {
  response.cookies.set(RUNTIME_COOKIE,token,{httpOnly:true,secure:true,sameSite:'lax',path:'/',maxAge:400*86400});
}
export function runtimeFailure(error:unknown) {
  const known=error instanceof RuntimeError || error instanceof ApiError;
  return NextResponse.json({error:known?error.code:'RUNTIME_UNAVAILABLE'},{status:known?error.status:503,headers:{'cache-control':'no-store'}});
}
