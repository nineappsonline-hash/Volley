import {NextRequest,NextResponse} from 'next/server';
import {applicationPreviewEnabled} from '@/lib/cloudflare/application-mode';
import {migratedAuthFetch} from '@/lib/cloudflare/migrated-auth';
import {RuntimeError,runtimeFailure} from '@/lib/cloudflare/server';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(request:NextRequest){try{
 if(!applicationPreviewEnabled())throw new RuntimeError(404,'NOT_FOUND');
 const query=request.nextUrl.searchParams;
 const response=await migratedAuthFetch('/public/media',{method:'POST',body:{entity:query.get('entity'),id:query.get('id'),slot:query.get('slot'),index:query.get('index')}});
 const headers=new Headers({'cache-control':'no-store','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'",'referrer-policy':'no-referrer'});
 for(const name of ['content-type','content-disposition'])if(response.headers.has(name))headers.set(name,response.headers.get(name)!);
 return new NextResponse(response.body,{status:response.status,headers});
}catch(error){return runtimeFailure(error);}}
