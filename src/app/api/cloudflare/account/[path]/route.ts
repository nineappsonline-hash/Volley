import { NextRequest,NextResponse } from 'next/server';
import { applicationPreviewEnabled,walletPreviewEnabled } from '@/lib/cloudflare/application-mode';
import { MIGRATED_AUTH_COOKIE,migratedAuthFetch } from '@/lib/cloudflare/migrated-auth';
import { requireSameOrigin,runtimeFailure,RuntimeError } from '@/lib/cloudflare/server';
import { readJson } from '../../../../../../cloudflare/runtime/security.mjs';
export const runtime='nodejs';
async function handle(request:NextRequest,{params}:{params:{path:string}}){try{
 const route=request.method+' '+params.path;
 const walletRoute=['GET wallet','POST wallet-book','POST wallet-cancel-request','GET wallet-refunds','POST wallet-refund-claim','POST wallet-refund'].includes(route);
 if(walletRoute&&!walletPreviewEnabled())throw new RuntimeError(404,'NOT_FOUND');
 if(!applicationPreviewEnabled()||(!walletRoute&&!['GET context','GET games','GET my-games','GET academy','GET member-roster','GET member-session-costs','GET history','GET venues','GET admin-stats','GET admin-orders','POST games/join','POST games/leave','GET notifications','GET username','PATCH profile','POST notifications-read'].includes(route)))throw new RuntimeError(404,'NOT_FOUND');
 const token=request.cookies.get(MIGRATED_AUTH_COOKIE)?.value;if(!token)throw new RuntimeError(401,'NOT_AUTHENTICATED');
 if(request.method!=='GET')requireSameOrigin(request);
 const readPost=['notifications','username'].includes(params.path);
 const body=request.method!=='GET'?await readJson(request):params.path==='notifications'?{limit:Number(request.nextUrl.searchParams.get('limit')??30)}:params.path==='username'?{username:request.nextUrl.searchParams.get('username')}:undefined;
 const response=await migratedAuthFetch('/account/'+params.path,{token,method:readPost?'POST':request.method,...(body?{body}:{})});return NextResponse.json(await response.json(),{status:response.status,headers:{'cache-control':'no-store'}});
}catch(error){return runtimeFailure(error);}}
export const GET=handle;export const PATCH=handle;export const POST=handle;
