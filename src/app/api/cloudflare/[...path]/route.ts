import { NextResponse,type NextRequest } from 'next/server';
import { RUNTIME_COOKIE,RuntimeError,requireSameOrigin,runtimeEnabled,runtimeFailure,runtimeFetch,setRuntimeCookie } from '@/lib/cloudflare/server';
import { boundedBytes,readJson } from '../../../../../cloudflare/runtime/security.mjs';

export const runtime='nodejs';
const allowed=new Set(['GET session','POST logout','GET games','POST games/join','PUT uploads/receipt','GET uploads/receipt']);
async function handle(request:NextRequest,{params}:{params:{path:string[]}}) {
  try {
    if(!runtimeEnabled())throw new RuntimeError(404,'NOT_FOUND');
    const path=params.path.join('/');
    if(!allowed.has(request.method+' '+path))throw new RuntimeError(404,'NOT_FOUND');
    if(!['GET','HEAD'].includes(request.method))requireSameOrigin(request);
    const token=request.cookies.get(RUNTIME_COOKIE)?.value;
    if(!token)throw new RuntimeError(401,'NOT_AUTHENTICATED');
    const suffix=path==='uploads/receipt'&&request.method==='GET'?'?key='+encodeURIComponent(request.nextUrl.searchParams.get('key')??''):'';
    const upload=request.method==='PUT';
    const response=await runtimeFetch('/'+path+suffix,{method:request.method,token,
      ...(upload?{binary:await boundedBytes(request,5*1024*1024),contentType:request.headers.get('content-type')??undefined}:{}),
      ...(request.method==='POST'?{body:await readJson(request)}:{}),
    });
    const headers=new Headers({'cache-control':'no-store','x-content-type-options':'nosniff'});
    for(const name of ['content-type','content-disposition'])if(response.headers.has(name))headers.set(name,response.headers.get(name)!);
    const result=new NextResponse(response.body,{status:response.status,headers});
    if(response.ok&&path==='session')setRuntimeCookie(result,token);
    if(response.ok&&path==='logout')result.cookies.set(RUNTIME_COOKIE,'',{httpOnly:true,secure:true,sameSite:'lax',path:'/',maxAge:0});
    return result;
  }catch(error){return runtimeFailure(error);}
}
export const GET=handle;
export const POST=handle;
export const PUT=handle;
