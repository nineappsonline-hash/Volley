import {NextRequest,NextResponse} from 'next/server';
import {applicationPreviewEnabled} from '@/lib/cloudflare/application-mode';
import {migratedAuthCall} from '@/lib/cloudflare/migrated-auth';
import {RuntimeError,runtimeFailure} from '@/lib/cloudflare/server';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(request:NextRequest){try{
 if(!applicationPreviewEnabled())throw new RuntimeError(404,'NOT_FOUND');
 const result=await migratedAuthCall('/public/details',{view:'training-catalog',academyId:request.nextUrl.searchParams.get('academyId')});
 return NextResponse.json(result,{headers:{'cache-control':'no-store'}});
}catch(error){return runtimeFailure(error);}}
