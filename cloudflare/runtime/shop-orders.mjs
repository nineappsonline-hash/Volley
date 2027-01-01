import {shopAdmin} from './shop-admin.mjs';
import {ApiError,boundedBytes,sha256,uuid,isPlatformAdmin} from './security.mjs';
import {piastres} from './games.mjs';
import {mediaReference,verifiedMediaRecord,readVerifiedRawMedia} from './public-media.mjs';
import {shopMediaId,readNativeShopPhoto} from './shop-media.mjs';
const fail=(code,status=409)=>{throw new ApiError(status,code)};
const assert=(db,sql,...args)=>db.prepare('INSERT OR REPLACE INTO playza_runtime_assert(id,ok) VALUES(1,('+sql+'))').bind(...args);
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const clean=(v,max)=>typeof v==='string'&&v.trim().length<=max?v.trim():'';
const ownerKey=b=>b.member_id??'guest:'+b.guest_hash;
const guard=(db,s,admin=false)=>assert(db,`SELECT count(*) FROM playza_runtime_sessions s JOIN _playza_auth_users u ON u.id=s.user_id WHERE s.user_id=? AND s.token_hash=? AND s.revoked_at IS NULL AND json_extract(u.record_json,'$.deleted_at') IS NULL AND (json_extract(u.record_json,'$.banned_until') IS NULL OR julianday(json_extract(u.record_json,'$.banned_until'))<=julianday('now')) AND coalesce(json_extract(u.record_json,'$.is_anonymous'),0)=0${admin?" AND lower(json_extract(u.record_json,'$.email'))=? AND json_extract(u.record_json,'$.email_confirmed_at') IS NOT NULL":''}`,s.account.id,s.hash,...(admin?[s.account.email.toLowerCase()]:[]));
const noCardSQL="NOT EXISTS(SELECT 1 FROM kashier_orders c WHERE c.kind='shop' AND c.target_id=shop_orders.id AND c.mode='live' AND c.status IN('pending','processing','paid','review_required'))";
const noCard=(db,id)=>assert(db,"SELECT CASE WHEN count(*)=0 THEN 1 ELSE 0 END FROM kashier_orders c WHERE c.kind='shop' AND c.target_id=? AND c.mode='live' AND c.status IN('pending','processing','paid','review_required')",id);
function identity(s,guestHash){if(s)return {key:s.account.id,member:s.account.id,guest:null};if(!hex(guestHash))fail('NOT_AUTHENTICATED',401);return {key:'guest:'+guestHash,member:null,guest:guestHash}}
export async function expireShopOrders(db){await db.prepare(`UPDATE shop_orders SET status='expired' WHERE status='awaiting_payment' AND julianday(hold_until)<=julianday('now') AND receipt_url IS NULL AND coalesce(pay_method,'')<>'kashier' AND ${noCardSQL} AND EXISTS(SELECT 1 FROM shop_variants v WHERE v.id=shop_orders.variant_id) AND EXISTS(SELECT 1 FROM sqlite_master WHERE type='trigger' AND name='native_shop_release')`).run();}
function parseImages(value){try{const a=JSON.parse(value??'[]');return Array.isArray(a)?a:[]}catch{return []}}
async function view(db,bucket,row,admin=false){
 const {guest_hash,guest_rate_key,request_id,...data}=row;
 const raw=await db.prepare('SELECT product_id FROM shop_variants WHERE id=?').bind(row.variant_id).first();
 const nid=shopMediaId(row.product_image),legacy=mediaReference(row.product_image,'shop-images');
 const safe=nid&&raw?await db.prepare('SELECT id FROM playza_native_shop_media WHERE id=? AND product_id=?').bind(nid,raw.product_id).first():legacy?await verifiedMediaRecord(db,legacy):null;
 const image=safe?'/api/cloudflare/shop-order-photo?orderId='+row.id+(admin?'&admin=1':row.member_id===null?'&guest=1':''):null;
 const proof=admin&&row.receipt_url?await db.prepare('SELECT u.content_type FROM playza_runtime_uploads u JOIN playza_runtime_receipt_claims c ON c.object_key=u.object_key AND c.user_id=u.owner_id JOIN playza_runtime_receipt_hashes h ON h.object_key=u.object_key AND h.owner_id=u.owner_id WHERE u.object_key=? AND u.owner_id=? AND c.participant_id=?').bind(row.receipt_url,ownerKey(row),row.id).first():null;
 return {...data,product_image:image,receipt_url:proof?'/api/cloudflare/shop-receipt?orderId='+row.id:null,...(admin?{receipt_content_type:proof?.content_type??null,receipt_unverified:!!row.receipt_url&&!proof}:{})};
}
async function getOrder(db,id,who,admin=false){if(!uuid(id))fail('NOT_FOUND',404);const b=await db.prepare('SELECT * FROM shop_orders WHERE id=?').bind(id).first();if(!b||!admin&&ownerKey(b)!==who.key)fail('NOT_FOUND',404);return b}
export async function shopOrders(db,bucket,session,input){
 const action=input.action;
 if(action==='order-photo')return readShopOrderPhoto(db,bucket,session,input);
 if(['admin-products','save-product','delete-product'].includes(action))return shopAdmin(db,bucket,session,input);
 if(action==='admin-orders'||action==='card-orders'||action==='review'){
  if(!session||!isPlatformAdmin(session.account))fail('ADMIN_REQUIRED',403);
  if(action==='review')return reviewShop(db,bucket,session,input);
  if(action==='card-orders')return {orders:(await db.prepare("SELECT id,target_id,mode,status FROM kashier_orders WHERE kind='shop' ORDER BY created_at DESC LIMIT 200").all()).results};
  await expireShopOrders(db);const {results}=await db.prepare('SELECT * FROM shop_orders ORDER BY CASE WHEN status IN ('pending_review','review_required') THEN 0 ELSE 1 END,created_at DESC,id DESC LIMIT 200').all();return {orders:await Promise.all(results.map(b=>view(db,bucket,b,true)))};
 }
 const who=identity(session,input.guestHash);
 if(action==='orders'){await expireShopOrders(db);const {results}=await db.prepare('SELECT * FROM shop_orders WHERE '+(who.member?'member_id=?':'member_id IS NULL AND guest_hash=?')+' ORDER BY created_at DESC,id DESC LIMIT 100').bind(who.member??who.guest).all();return {orders:await Promise.all(results.map(b=>view(db,bucket,b)))};}
 if(action==='expire'){if(!session||!isPlatformAdmin(session.account))fail('ADMIN_REQUIRED',403);await expireShopOrders(db);return {ok:true};}
 if(action!=='create')fail('INVALID_ACTION',400);
 const {variant,quantity,fulfillment,requestId,expectedTotalPiastres}=input,name=clean(input.name,120),phone=clean(input.phone,30),address=fulfillment==='delivery'?clean(input.address,500):'';
 if(!uuid(variant)||!uuid(requestId)||!Number.isInteger(quantity)||quantity<1||quantity>10||!['delivery','collection'].includes(fulfillment)||name.length<2||phone.length<7||fulfillment==='delivery'&&address.length<10||!Number.isSafeInteger(expectedTotalPiastres)||expectedTotalPiastres<=0||expectedTotalPiastres>1000000000)fail('INVALID_SHOP_ORDER',400);
 const hash=await sha256(JSON.stringify({variant,quantity,fulfillment,name,phone,address,expectedTotalPiastres}));
 const replay=async()=>{const r=await db.prepare('SELECT order_id,input_hash FROM playza_native_shop_requests WHERE identity_key=? AND request_id=?').bind(who.key,requestId).first();if(r&&r.input_hash!==hash)fail('REQUEST_ID_REUSED');return r?view(db,bucket,await getOrder(db,r.order_id,who)):null};
 const old=await replay();if(old)return {order:old,replayed:true};
 await expireShopOrders(db);
 const v=await db.prepare('SELECT v.*,p.name product_name,p.price,p.published,p.deleted_at FROM shop_variants v JOIN shop_products p ON p.id=v.product_id WHERE v.id=?').bind(variant).first();
 if(!v||!v.active||!v.published||v.deleted_at||v.stock<quantity)fail('SHOP_OUT_OF_STOCK');
 const price=piastres(v.price),fee=fulfillment==='delivery'?9000:0,total=price*quantity+fee;
 if(price<=0||total!==expectedTotalPiastres)fail('PRICE_CHANGED');
 const id=crypto.randomUUID(),created=new Date().toISOString(),until=new Date(Date.now()+1800000).toISOString(),image=parseImages(v.images)[0]??null,rate=hex(input.rateKey)?input.rateKey:null;
 const commands=[];
 if(session)commands.push(guard(db,session));
 else{
  commands.push(assert(db,"SELECT CASE WHEN count(*)<3 THEN 1 ELSE 0 END FROM shop_orders WHERE guest_hash=? AND status='awaiting_payment'",who.guest));
  if(rate)commands.push(assert(db,"SELECT CASE WHEN count(*)<10 THEN 1 ELSE 0 END FROM shop_orders WHERE guest_rate_key=? AND julianday(created_at)>julianday('now','-1 hour')",rate));
 }
 commands.push(assert(db,'SELECT count(*) FROM shop_variants x JOIN shop_products p ON p.id=x.product_id WHERE x.id=? AND x.active=1 AND x.stock>=? AND x.product_id=? AND x.color IS ? AND x.size IS ? AND x.images IS ? AND p.name IS ? AND p.price IS ? AND p.published=1 AND p.deleted_at IS NULL',variant,quantity,v.product_id,v.color,v.size,v.images,v.product_name,v.price),
 db.prepare('UPDATE shop_variants SET stock=stock-? WHERE id=?').bind(quantity,variant),
 db.prepare("INSERT INTO shop_orders(id,member_id,guest_hash,guest_rate_key,variant_id,product_name,color,size,quantity,unit_price,delivery_fee,total,fulfillment,customer_name,phone,address,status,hold_until,created_at,request_id,product_image) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'awaiting_payment',?,?,?,?)").bind(id,who.member,who.guest,who.guest?rate:null,variant,v.product_name,v.color,v.size,quantity,price/100,fee/100,total/100,fulfillment,name,phone,address,until,created,requestId,image),
 db.prepare('INSERT INTO playza_native_shop_requests(identity_key,request_id,order_id,input_hash) VALUES(?,?,?,?)').bind(who.key,requestId,id,hash));
 try{await db.batch(commands)}catch{const prior=await replay();if(prior)return {order:prior,replayed:true};fail('SHOP_ORDER_CONFLICT')}
 return {order:await view(db,bucket,await getOrder(db,id,who)),replayed:false};
}
function mime(b){
 if(b.length>=3&&b[0]===255&&b[1]===216&&b[2]===255)return ['image/jpeg','jpg'];
 if(b.length>=8&&[137,80,78,71,13,10,26,10].every((x,i)=>b[i]===x))return ['image/png','png'];
 if(b.length>=12&&Buffer.from(b.subarray(0,4)).toString()==='RIFF'&&Buffer.from(b.subarray(8,12)).toString()==='WEBP')return ['image/webp','webp'];
 if(b.length>=5&&Buffer.from(b.subarray(0,5)).toString()==='%PDF-')return ['application/pdf','pdf'];
 fail('RECEIPT_TYPE_REQUIRED',415)
}
const orderGuard=(db,b)=>assert(db,'SELECT count(*) FROM shop_orders WHERE id=? AND member_id IS ? AND guest_hash IS ? AND variant_id IS ? AND quantity IS ? AND total IS ? AND status IS ? AND pay_method IS ? AND receipt_url IS ? AND hold_until IS ?',b.id,b.member_id,b.guest_hash,b.variant_id,b.quantity,b.total,b.status,b.pay_method,b.receipt_url,b.hold_until);
export async function submitShopReceipt(db,bucket,session,request){
 const content=request.headers.get('content-type')??'';if(!content.startsWith('multipart/form-data;')||!bucket)fail('INVALID_RECEIPT',400);
 let form;try{form=await new Response(await boundedBytes(request,8*1024*1024+16384),{headers:{'content-type':content}}).formData()}catch(e){if(e instanceof ApiError)throw e;fail('INVALID_RECEIPT',400)}
 const who=identity(session,form.get('guestHash')),id=form.get('orderId'),method=form.get('method'),amount=Number(form.get('expectedTotalPiastres')),file=form.get('receipt');
 if(!uuid(id)||!['instapay','e_wallet'].includes(method)||!Number.isSafeInteger(amount)||amount<1||!file||typeof file==='string'||file.size<1||file.size>8*1024*1024)fail('INVALID_RECEIPT',400);
 const b=await getOrder(db,id,who),bytes=new Uint8Array(await file.arrayBuffer()),[type,ext]=mime(bytes),digest=await sha256(bytes);
 if(file.type!==type||amount!==piastres(b.total))fail('INVALID_RECEIPT',400);
 const previous=await db.prepare('SELECT * FROM playza_native_shop_payments WHERE order_id=?').bind(id).first();
 if(b.status==='pending_review'&&previous?.owner_key===who.key&&previous.receipt_sha256===digest&&previous.method===method)return {ok:true};
 if(b.status!=='awaiting_payment'||Date.parse(b.hold_until)<=Date.now()||b.receipt_url||b.pay_method==='kashier')fail('SHOP_RESERVATION_EXPIRED');
 const key='runtime/shop-receipts/'+id+'/'+digest+'.'+ext,now=new Date().toISOString();
 await bucket.put(key,bytes,{httpMetadata:{contentType:type,cacheControl:'private, no-store'},customMetadata:{ownerKey:who.key,orderId:id}});
 const commands=[...(session?[guard(db,session)]:[]),orderGuard(db,b),noCard(db,id),assert(db,"SELECT CASE WHEN julianday(?)>julianday('now') THEN 1 ELSE 0 END",b.hold_until),
 db.prepare('INSERT INTO playza_runtime_uploads(object_key,owner_id,content_type,byte_length,created_at) VALUES(?,?,?,?,?)').bind(key,who.key,type,bytes.length,now),
 db.prepare('INSERT INTO playza_runtime_receipt_hashes(object_key,owner_id,sha256) VALUES(?,?,?)').bind(key,who.key,digest),
 db.prepare('INSERT INTO playza_runtime_receipt_claims(object_key,participant_id,user_id) VALUES(?,?,?)').bind(key,id,who.key),
 db.prepare("INSERT INTO playza_native_shop_payments(order_id,owner_key,method,receipt_key,receipt_sha256,amount_piastres,status,created_at) VALUES(?,?,?,?,?,?,'pending',?)").bind(id,who.key,method,key,digest,amount,now),
 db.prepare("UPDATE shop_orders SET status='pending_review',pay_method=?,receipt_url=? WHERE id=?").bind(method,key,id)];
 try{await db.batch(commands)}catch{const prior=await db.prepare('SELECT * FROM playza_native_shop_payments WHERE order_id=?').bind(id).first();if(prior?.owner_key===who.key&&prior.receipt_sha256===digest&&prior.method===method)return {ok:true};fail('SHOP_RECEIPT_CONFLICT')}
 return {ok:true};
}
async function shopProof(db,bucket,b){
 const owner=ownerKey(b);if(!b.receipt_url||!bucket)fail('SHOP_RECEIPT_RECONCILIATION_REQUIRED');
 const meta=await db.prepare('SELECT u.object_key,u.owner_id,u.content_type,u.byte_length,h.sha256 FROM playza_runtime_uploads u JOIN playza_runtime_receipt_hashes h ON h.object_key=u.object_key AND h.owner_id=u.owner_id JOIN playza_runtime_receipt_claims c ON c.object_key=u.object_key AND c.user_id=u.owner_id WHERE u.object_key=? AND u.owner_id=? AND c.participant_id=?').bind(b.receipt_url,owner,b.id).first();
 if(!meta||!Number.isInteger(meta.byte_length)||meta.byte_length<1||meta.byte_length>8*1024*1024||!['image/jpeg','image/png','image/webp','application/pdf'].includes(meta.content_type))fail('SHOP_RECEIPT_RECONCILIATION_REQUIRED');
 const o=await bucket.get(meta.object_key),bytes=o&&(typeof o.arrayBuffer==='function'?new Uint8Array(await o.arrayBuffer()):o.body instanceof Uint8Array?o.body:null);
 if(!bytes||bytes.length!==meta.byte_length||await sha256(bytes)!==meta.sha256)fail('SHOP_RECEIPT_RECONCILIATION_REQUIRED');
 return {meta,bytes};
}
export async function readShopReceipt(db,bucket,session,input){
 if(!session||!isPlatformAdmin(session.account))fail('NOT_FOUND',404);
 const b=await getOrder(db,input.orderId,null,true),{meta,bytes}=await shopProof(db,bucket,b);
 return new Response(bytes,{headers:{'content-type':meta.content_type,'cache-control':'private, no-store','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'",'referrer-policy':'no-referrer','content-disposition':meta.content_type==='application/pdf'?'attachment; filename="receipt.pdf"':'inline'}});
}
async function reviewShop(db,bucket,session,input){
 const b=await getOrder(db,input.orderId,null,true),action=input.operation,now=new Date().toISOString(),total=piastres(b.total),ref=clean(input.paymentReference,200),note=clean(input.note,1000);
 if(!['approve','reject','fulfill'].includes(action))fail('INVALID_SHOP_REVIEW',400);
 if(action==='fulfill'){
  if(b.status==='fulfilled')return {ok:true};if(b.status!=='paid')fail('SHOP_ORDER_NOT_PAID');
  try{await db.batch([guard(db,session,true),orderGuard(db,b),db.prepare("UPDATE shop_orders SET status='fulfilled',reviewed_at=? WHERE id=?").bind(now,b.id)])}catch{fail('SHOP_REVIEW_CONFLICT')}return {ok:true};
 }
 if(action==='approve'&&(!ref||input.expectedTotalPiastres!==total)||action==='reject'&&!note)fail('SHOP_REVIEW_DETAILS_REQUIRED',400);
 const status=action==='approve'?'approved':'rejected',next=action==='approve'?'paid':'rejected',prior=await db.prepare('SELECT * FROM playza_native_shop_payments WHERE order_id=?').bind(b.id).first();
 if(b.status===next&&prior?.status===status&&prior.reviewer_id===session.account.id&&(action==='approve'?prior.payment_reference===ref:prior.review_reason===note))return {ok:true};
 if(b.status!=='pending_review'||!['instapay','e_wallet'].includes(b.pay_method))fail('SHOP_REVIEW_UNAVAILABLE');
 const {meta}=await shopProof(db,bucket,b),owner=ownerKey(b);
 if(prior&&(prior.owner_key!==owner||prior.status!=='pending'||prior.receipt_sha256!==meta.sha256||prior.receipt_key!==b.receipt_url||prior.amount_piastres!==total))fail('SHOP_RECEIPT_RECONCILIATION_REQUIRED');
 const commands=[guard(db,session,true),orderGuard(db,b),noCard(db,b.id),
 assert(db,'SELECT count(*) FROM playza_runtime_receipt_claims c JOIN playza_runtime_receipt_hashes h ON h.object_key=c.object_key AND h.owner_id=c.user_id WHERE c.object_key=? AND c.participant_id=? AND c.user_id=? AND h.sha256=?',meta.object_key,b.id,owner,meta.sha256),
 assert(db,"SELECT CASE WHEN count(*)=0 THEN 1 ELSE 0 END FROM playza_runtime_receipt_claims c JOIN playza_runtime_receipt_hashes h ON h.object_key=c.object_key WHERE h.sha256=? AND (c.participant_id<>? OR c.user_id<>? OR c.object_key<>?)",meta.sha256,b.id,owner,meta.object_key)];
 if(!prior)commands.push(db.prepare("INSERT INTO playza_native_shop_payments(order_id,owner_key,method,receipt_key,receipt_sha256,amount_piastres,status,created_at) VALUES(?,?,?,?,?,?,'pending',?)").bind(b.id,owner,b.pay_method,b.receipt_url,meta.sha256,total,b.created_at??now));
 commands.push(db.prepare('UPDATE playza_native_shop_payments SET status=?,reviewed_at=?,reviewer_id=?,payment_reference=?,review_reason=? WHERE order_id=?').bind(status,now,session.account.id,action==='approve'?ref:null,note||null,b.id),
 db.prepare('UPDATE shop_orders SET status=?,reviewed_at=? WHERE id=?').bind(next,now,b.id));
 if(b.member_id)commands.push(db.prepare("INSERT INTO notifications(id,recipient_id,type,title,body,link,is_read,created_at) VALUES(?,?,'shop_order',?,?,'/shop/orders',0,?)").bind(crypto.randomUUID(),b.member_id,action==='approve'?'Order payment approved':'Order payment rejected',action==='approve'?'Your shop order is being prepared.':note,now));
 try{await db.batch(commands)}catch{fail('SHOP_REVIEW_CONFLICT')}return {ok:true};
}

export async function readShopOrderPhoto(db,bucket,session,input){
 const admin=input.admin===true;if(admin&&(!session||!isPlatformAdmin(session.account)))fail('NOT_FOUND',404);
 const who=admin?null:identity(session,input.guestHash),o=await getOrder(db,input.orderId,who,admin);
 const nid=shopMediaId(o.product_image);
 if(nid){const v=await db.prepare('SELECT product_id FROM shop_variants WHERE id=?').bind(o.variant_id).first();if(!v)fail('NOT_FOUND',404);return readNativeShopPhoto(db,bucket,nid,false,v.product_id)}
 return readVerifiedRawMedia(db,bucket,o.product_image,'shop-images');
}
