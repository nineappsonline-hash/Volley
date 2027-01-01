import { NextRequest,NextResponse } from 'next/server';
import { applicationPreviewEnabled,walletPreviewEnabled,nativeMatchEnabled } from '@/lib/cloudflare/application-mode';
import { MIGRATED_AUTH_COOKIE,migratedAuthFetch } from '@/lib/cloudflare/migrated-auth';
import { requireSameOrigin,runtimeFailure,RuntimeError } from '@/lib/cloudflare/server';
import { readJson,boundedBytes } from '../../../../../../cloudflare/runtime/security.mjs';
export const runtime='nodejs';
async function handle(request:NextRequest,{params}:{params:{path:string}}){try{
 const route=request.method+' '+params.path;
 const walletRoute=['GET wallet','POST wallet-book','POST wallet-cancel-request','GET wallet-refunds','POST wallet-refund-claim','POST wallet-refund','GET refund-requests','GET admin-refund-requests','POST admin-refund-requests','GET refund-proof','PUT refund-proof'].includes(route);
 const matchRoute=['POST match-create','POST match-quote','POST match-rent-quote','POST match-rent','POST match-book','POST match-pay','POST match-leave','PUT match-receipt','GET match-receipt','GET match-review','POST match-review','GET match-admin','POST match-admin-remove','POST match-admin-add','POST match-cancel','POST match-settings'].includes(route);
 if(matchRoute&&!nativeMatchEnabled())throw new RuntimeError(404,'NOT_FOUND');
 if(walletRoute&&!walletPreviewEnabled())throw new RuntimeError(404,'NOT_FOUND');
 if(!applicationPreviewEnabled()||(!walletRoute&&!matchRoute&&!['POST player-skill-ratings','POST admin-player-skill-ratings','GET context','GET games','GET my-games','GET my-tournaments','POST family','POST evaluations','POST deletion-request','GET upcoming-tournaments','GET academy','GET member-roster','GET member-session-costs','GET history','GET venues','GET admin-stats','GET admin-orders','POST games/join','POST games/leave','GET notifications','GET username','PATCH profile','POST notifications-read','POST moderation','POST platform-records','POST admin-management','POST push-broadcast','POST push-registration','POST academy-member','POST owner-rentals','POST owner-payouts'].includes(route)))throw new RuntimeError(404,'NOT_FOUND');
 const token=request.cookies.get(MIGRATED_AUTH_COOKIE)?.value;if(!token)throw new RuntimeError(401,'NOT_AUTHENTICATED');
 if(request.method!=='GET')requireSameOrigin(request);
 const readPost=['notifications','username'].includes(params.path);
 const refundProof=params.path==='refund-proof';
 const receipt=params.path==='match-receipt'||refundProof;
 const body=request.method!=='GET'&&!receipt?await readJson(request,params.path==='academy-member'?512*1024:32768):params.path==='notifications'?{limit:Number(request.nextUrl.searchParams.get('limit')??30)}:params.path==='username'?{username:request.nextUrl.searchParams.get('username')}:undefined;
 const response=await migratedAuthFetch('/account/'+params.path,{token,method:readPost?'POST':request.method,...(body?{body}:{}),...(receipt&&request.method==='PUT'?{binary:await boundedBytes(request,5*1024*1024),contentType:request.headers.get('content-type')??'application/octet-stream'}:{}),...(refundProof?{query:'?participantId='+encodeURIComponent(request.nextUrl.searchParams.get('participantId')??'')+(request.nextUrl.searchParams.get('download')==='1'?'&download=1':'')}:receipt&&request.method==='GET'?{query:'?key='+encodeURIComponent(request.nextUrl.searchParams.get('key')??'')}:{})});
 if(receipt&&request.method==='GET'&&response.ok){const headers=new Headers({'cache-control':'private, no-store','x-content-type-options':'nosniff'});for(const h of ['content-type','content-disposition','content-security-policy','referrer-policy'])if(response.headers.has(h))headers.set(h,response.headers.get(h)!);return new NextResponse(response.body,{status:response.status,headers});}
 return NextResponse.json(await response.json(),{status:response.status,headers:{'cache-control':'no-store'}});
}catch(error){return runtimeFailure(error);}}
export const GET=handle;export const PATCH=handle;export const POST=handle;export const PUT=handle;
