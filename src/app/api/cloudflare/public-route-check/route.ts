import {NextRequest,NextResponse} from 'next/server';
import {applicationPreviewEnabled} from '@/lib/cloudflare/application-mode';
import {nativePublicDetails} from '@/lib/cloudflare/public-details';
export const dynamic='force-dynamic';
export async function GET(request:NextRequest){
 if(!applicationPreviewEnabled())return NextResponse.json({exists:false},{status:404});
 const kind=request.nextUrl.searchParams.get('kind'),id=request.nextUrl.searchParams.get('id')??'';
 if(!['court','academy'].includes(kind??'')||!id||id.length>200)return NextResponse.json({exists:false},{status:404});
 try{const data=await nativePublicDetails<{exists:boolean}>({view:'route-exists',kind,...(kind==='court'?{id}:{slug:id})});return NextResponse.json(data,{status:data.exists?200:404,headers:{'cache-control':'no-store'}});}
 catch{return NextResponse.json({error:'PUBLIC_LOOKUP_UNAVAILABLE'},{status:503,headers:{'cache-control':'no-store'}});}
}
