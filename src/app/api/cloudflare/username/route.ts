import {NextRequest,NextResponse} from 'next/server';
import {applicationPreviewEnabled} from '@/lib/cloudflare/application-mode';
import {migratedAuthFetch} from '@/lib/cloudflare/migrated-auth';
import {courtDraft} from '@/lib/cloudflare/court-draft';
import {RuntimeError,runtimeFailure} from '@/lib/cloudflare/server';
export const runtime='nodejs';export async function GET(request:NextRequest){try{
 if(!applicationPreviewEnabled())throw new RuntimeError(404,'NOT_FOUND');
 const r=await migratedAuthFetch('/public/username',{method:'POST',body:{username:request.nextUrl.searchParams.get('username'),ipHash:courtDraft(request).ip}});
 return NextResponse.json(await r.json(),{status:r.status,headers:{'cache-control':'no-store'}})
}catch(e){return runtimeFailure(e)}}
