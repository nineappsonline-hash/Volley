import { NextRequest,NextResponse } from 'next/server';
import { applicationPreviewEnabled } from '@/lib/cloudflare/application-mode';
import { MIGRATED_AUTH_COOKIE,migratedAuthFetch } from '@/lib/cloudflare/migrated-auth';
import { runtimeFailure,RuntimeError } from '@/lib/cloudflare/server';
export const runtime='nodejs';
export async function GET(request:NextRequest,{params}:{params:{path:string}}){try{
 if(!applicationPreviewEnabled()||!['context','games'].includes(params.path))throw new RuntimeError(404,'NOT_FOUND');
 const token=request.cookies.get(MIGRATED_AUTH_COOKIE)?.value;if(!token)throw new RuntimeError(401,'NOT_AUTHENTICATED');
 const response=await migratedAuthFetch('/account/'+params.path,{token});return NextResponse.json(await response.json(),{status:response.status,headers:{'cache-control':'no-store'}});
}catch(error){return runtimeFailure(error);}}
