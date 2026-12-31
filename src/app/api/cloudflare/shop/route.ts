import {createHmac} from 'node:crypto';
import {NextRequest,NextResponse} from 'next/server';
import {applicationPreviewEnabled} from '@/lib/cloudflare/application-mode';
import {MIGRATED_AUTH_COOKIE,migratedAuthFetch} from '@/lib/cloudflare/migrated-auth';
import {RuntimeError,runtimeFailure,requireSameOrigin} from '@/lib/cloudflare/server';
import {guestToken,guestHash,newGuestToken,SHOP_GUEST_COOKIE} from '@/lib/shop-guest';
import {readJson,boundedBytes} from '../../../../../cloudflare/runtime/security.mjs';
export const runtime='nodejs';
export const dynamic='force-dynamic';
async function handle(request:NextRequest){try{
 if(!applicationPreviewEnabled())throw new RuntimeError(404,'NOT_FOUND');
 const token=request.cookies.get(MIGRATED_AUTH_COOKIE)?.value;
 const guest=guestToken(request)??newGuestToken(),hash=guestHash(guest);
 const respond=(data:unknown,status=200)=>{
  const result=NextResponse.json(data,{status,headers:{'cache-control':'private, no-store'}});
  result.cookies.set(SHOP_GUEST_COOKIE,guest,{httpOnly:true,secure:true,sameSite:'lax',path:'/',maxAge:7776000});return result;
 };
 if(request.method==='GET'){
  const guestResponse=await migratedAuthFetch('/guest/shop',{method:'POST',body:{action:'orders',guestHash:hash}});
  if(!guestResponse.ok)return respond(await guestResponse.json(),guestResponse.status);
  const g=await guestResponse.json();let orders=g.orders??[];
  if(token){const r=await migratedAuthFetch('/account/shop',{method:'POST',token,body:{action:'orders'}});if(!r.ok)return respond(await r.json(),r.status);orders=[...(await r.json()).orders,...orders];}
  return respond({orders:orders.sort((a:any,b:any)=>Date.parse(b.created_at)-Date.parse(a.created_at)),signedIn:!!token});
 }
 requireSameOrigin(request);
 if(request.method==='PUT'){
  const raw=await boundedBytes(request,8*1024*1024+16384),type=request.headers.get('content-type')??'';
  if(!type.startsWith('multipart/form-data;'))throw new RuntimeError(415,'FORM_REQUIRED');
  const incoming=await new Response(raw,{headers:{'content-type':type}}).formData(),receipt=incoming.get('receipt');
  if(!receipt||typeof receipt==='string')throw new RuntimeError(400,'RECEIPT_REQUIRED');
  const body=new FormData();for(const k of ['orderId','method','expectedTotalPiastres'])body.set(k,String(incoming.get(k)??''));body.set('receipt',receipt);
  // Existing guest reservations stay bound to the guest browser even if the
  // person subsequently signs in. The backend always checks exact ownership.
  const useGuest=incoming.get('guest')==='true'||!token;
  if(useGuest)body.set('guestHash',hash);
  const packed=new Response(body);const r=await migratedAuthFetch(useGuest?'/guest/shop-receipt':'/account/shop-receipt',{method:'PUT',token:useGuest?undefined:token,binary:new Uint8Array(await packed.arrayBuffer()),contentType:packed.headers.get('content-type')!});
  return respond(await r.json(),r.status);
 }
 const data=await readJson(request);
 if(data.action==='create'){
  const ip=request.headers.get('cf-connecting-ip')??request.headers.get('x-real-ip')??'unavailable';
  const rateKey=createHmac('sha256',process.env.PLAYZA_MIGRATED_AUTH_SERVICE_KEY??'unavailable').update('shop-rate:'+ip).digest('hex');
  const r=await migratedAuthFetch(token?'/account/shop':'/guest/shop',{method:'POST',token,body:{...data,guestHash:hash,rateKey}});return respond(await r.json(),r.status);
 }
 if(!token)throw new RuntimeError(401,'NOT_AUTHENTICATED');
 if(!['admin-orders','card-orders','review','admin-products','save-product','delete-product'].includes(data.action))throw new RuntimeError(404,'NOT_FOUND');
 const r=await migratedAuthFetch('/account/shop',{method:'POST',token,body:data});return respond(await r.json(),r.status);
}catch(error){return runtimeFailure(error);}}
export const GET=handle;export const POST=handle;export const PUT=handle;
