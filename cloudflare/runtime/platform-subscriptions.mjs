import {ApiError,uuid,sha256,isPlatformAdmin} from './security.mjs';
import {accountRole} from './account.mjs';
import {uploadReceipt} from './uploads.mjs';

const fail=(code,status=409)=>{throw new ApiError(status,code)};
const amountTable={member:{pro:{monthly:10000,semi:50000,yearly:100000}},academy:{plus:{monthly:150000,yearly:1500000},elite:{monthly:190000,yearly:1900000}}};
const months={monthly:1,semi:6,yearly:12};
const allowedMethods=new Set(['instapay','e_wallet']);
const clean=(x,max=200)=>typeof x==='string'&&x.trim()&&x.trim().length<=max?x.trim():'';
const check=(db,sql,...args)=>db.prepare('INSERT OR REPLACE INTO playza_runtime_assert(id,ok) VALUES(1,('+sql+'))').bind(...args);
const active="json_extract(u.record_json,'$.deleted_at') IS NULL AND json_extract(u.record_json,'$.email_confirmed_at') IS NOT NULL AND (json_extract(u.record_json,'$.banned_until') IS NULL OR julianday(json_extract(u.record_json,'$.banned_until'))<=julianday('now')) AND coalesce(json_extract(u.record_json,'$.is_anonymous'),0)=0";
const guard=(db,s,admin=false)=>check(db,'SELECT count(*) FROM playza_runtime_sessions s JOIN _playza_auth_users u ON u.id=s.user_id WHERE s.user_id=? AND s.token_hash=? AND s.revoked_at IS NULL AND '+active+(admin?" AND lower(json_extract(u.record_json,'$.email'))=?":''),s.account.id,s.hash,...(admin?[s.account.email.toLowerCase()]:[]));
const ownerGuard=(db,id,academy)=>check(db,"SELECT count(*) FROM profiles p JOIN _playza_auth_users u ON u.id=p.id WHERE p.id=? AND p.role='admin' AND p.academy_id=? AND p.is_active=1 AND json_extract(u.record_json,'$.raw_app_meta_data.role')='admin' AND "+active,id,academy);

export function subscriptionPrice(kind,plan,cycle){
 if(typeof kind!=='string'||typeof plan!=='string'||typeof cycle!=='string'||!Object.hasOwn(amountTable,kind)||!Object.hasOwn(amountTable[kind],plan)||!Object.hasOwn(amountTable[kind][plan],cycle))return null;
 return amountTable[kind][plan][cycle];
}
export function extendSubscriptionExpiry(prior,cycle,now=Date.now()){
 const prev=Date.parse(prior??''),d=new Date(Number.isFinite(prev)?Math.max(now,prev):now);
 const day=d.getUTCDate();d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()+months[cycle]);
 const last=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate();
 d.setUTCDate(Math.min(day,last));return d.toISOString();
}
const payStatus=s=>s==='approved'?'verified':s;
const rowById=(db,id)=>db.prepare('SELECT * FROM plan_subscriptions WHERE id=?').bind(id).first();
const nativePayment=(db,id)=>db.prepare('SELECT * FROM playza_native_subscription_payments WHERE subscription_id=?').bind(id).first();
async function receiptProof(db,bucket,row,claimed=false){
 if(!bucket||!clean(row.receipt_url,500)||!uuid(row.user_id))fail('RECEIPT_RECONCILIATION_REQUIRED');
 const meta=await db.prepare('SELECT u.object_key,u.owner_id,u.content_type,u.byte_length,h.sha256 FROM playza_runtime_uploads u JOIN playza_runtime_receipt_hashes h ON h.object_key=u.object_key AND h.owner_id=u.owner_id WHERE u.object_key=? AND u.owner_id=?').bind(row.receipt_url,row.user_id).first();
 if(!meta||!Number.isInteger(meta.byte_length)||meta.byte_length<1||meta.byte_length>5242880||!['image/jpeg','image/png','image/webp'].includes(meta.content_type))fail('RECEIPT_RECONCILIATION_REQUIRED');
 if(claimed){const c=await db.prepare('SELECT count(*) n FROM playza_runtime_receipt_claims WHERE object_key=? AND participant_id=? AND user_id=?').bind(meta.object_key,row.id,row.user_id).first();if(c?.n!==1)fail('RECEIPT_RECONCILIATION_REQUIRED');}
 const o=await bucket.get(meta.object_key);if(!o)fail('RECEIPT_NOT_FOUND',404);
 const bytes=typeof o.arrayBuffer==='function'?new Uint8Array(await o.arrayBuffer()):o.body instanceof Uint8Array?o.body:null;
 if(!bytes||bytes.length!==meta.byte_length||await sha256(bytes)!==meta.sha256)fail('RECEIPT_RECONCILIATION_REQUIRED');
 return {meta,bytes};
}
function legacyReceiptName(row){
 const raw=row.receipt_url;if(typeof raw!=='string'||raw.length>500||!uuid(row.user_id))return null;
 const name=raw.startsWith('subscription-receipts/')?raw.slice('subscription-receipts/'.length):raw;
 if(!name.startsWith(row.user_id+'/')||name.split('/').some(x=>!x||x==='.'||x==='..'||/[\\\x00-\x1f\x7f?#%]/.test(x)))return null;
 return name;
}
async function legacyProof(db,bucket,row){
 const name=legacyReceiptName(row);if(!name||!bucket)fail('RECEIPT_NOT_FOUND',404);
 const m=await db.prepare("SELECT source_sha256,verified_bytes,verified_content_type FROM _playza_migration_storage_objects WHERE bucket_id='subscription-receipts' AND object_name=? AND owner_id=? AND verified_at IS NOT NULL").bind(name,row.user_id).first();
 if(!m||!Number.isInteger(m.verified_bytes)||m.verified_bytes<1||m.verified_bytes>5242880||!['image/jpeg','image/png','image/webp'].includes(m.verified_content_type)||! /^[0-9a-f]{64}$/.test(m.source_sha256??''))fail('RECEIPT_NOT_FOUND',404);
 const o=await bucket.get('subscription-receipts/'+name);if(!o)fail('RECEIPT_NOT_FOUND',404);
 const bytes=typeof o.arrayBuffer==='function'?new Uint8Array(await o.arrayBuffer()):o.body instanceof Uint8Array?o.body:null;
 if(!bytes||bytes.length!==m.verified_bytes||await sha256(bytes)!==m.source_sha256)fail('RECEIPT_RECONCILIATION_REQUIRED');
 return {bytes,meta:{content_type:m.verified_content_type}};
}
const proofGuard=(db,row,meta)=>check(db,'SELECT count(*) FROM playza_runtime_uploads u JOIN playza_runtime_receipt_hashes h ON h.object_key=u.object_key AND h.owner_id=u.owner_id WHERE u.object_key=? AND u.owner_id=? AND h.sha256=? AND u.byte_length=?',row.receipt_url,row.user_id,meta.sha256,meta.byte_length);
async function list(db,s,admin,input){
 if(admin&&!isPlatformAdmin(s.account))fail('ADMIN_REQUIRED',403);
 const offset=input.offset??0;if(!Number.isInteger(offset)||offset<0||offset>50000)fail('INVALID_PAGE',400);
 const limit=admin?100:50,where=admin?"WHERE p.receipt_status IN('pending','verified','rejected')":"WHERE p.user_id=?";
 const pending="CASE WHEN p.receipt_status='pending' THEN 0 ELSE 1 END,";
 const {results}=await db.prepare(`SELECT p.id,p.user_id,p.academy_id,p.kind,p.plan,p.billing_cycle,p.amount,p.method,p.receipt_status,p.reviewed_by,p.reviewed_at,p.created_at,p.receipt_url,
  n.status native_status,n.payment_reference,n.review_reason,${admin?"u.name buyer_name,a.name academy_name,":"NULL buyer_name,NULL academy_name,"} CASE WHEN n.subscription_id IS NULL THEN 1 ELSE 0 END historical
 FROM plan_subscriptions p LEFT JOIN playza_native_subscription_payments n ON n.subscription_id=p.id ${admin?'LEFT JOIN profiles u ON u.id=p.user_id LEFT JOIN academies a ON a.id=p.academy_id':''}
 ${where} ORDER BY ${pending} p.created_at DESC,p.id DESC LIMIT ? OFFSET ?`).bind(...(admin?[]:[s.account.id]),limit+1,offset).all();
 return {rows:results.slice(0,limit).map(({receipt_url,...r})=>({...r,receipt_url:null,hasReceipt:!!receipt_url,historical:!!r.historical,reviewable:!r.historical&&r.native_status==='pending'&&r.receipt_status==='pending'&&!!receipt_url})),hasMore:results.length>limit};
}
async function availability(db,s){
 const p=await db.prepare('SELECT role,academy_id,is_active,member_plan,premium_expires_at FROM profiles WHERE id=?').bind(s.account.id).first(),role=accountRole(s.account),verified=!!s.account.email_confirmed_at;
 const memberAllowed=verified&&!!p&&['member','admin','super_admin'].includes(role)&&!(p.member_plan==='premium'&&p.premium_expires_at==null);
 const academyAllowed=verified&&role==='admin'&&p?.role==='admin'&&p.is_active===1&&uuid(p.academy_id)&&!!await db.prepare('SELECT 1 ok FROM academies WHERE id=?').bind(p.academy_id).first();
 const memberPending=!!await db.prepare("SELECT 1 ok FROM plan_subscriptions WHERE user_id=? AND kind='member' AND receipt_status='pending' LIMIT 1").bind(s.account.id).first();
 const academyPending=academyAllowed&&!!await db.prepare("SELECT 1 ok FROM plan_subscriptions WHERE academy_id=? AND kind='academy' AND receipt_status='pending' LIMIT 1").bind(p.academy_id).first();
 return {allowed:{member:memberAllowed,academy:academyAllowed},pending:{member:memberPending,academy:academyPending}};
}
async function purchase(db,bucket,s,input){
 if(!s.account.email_confirmed_at)fail('EMAIL_NOT_VERIFIED',403);
 const {kind,plan,billingCycle,method,receiptKey,expectedAmountPiastres}=input,amount=subscriptionPrice(kind,plan,billingCycle),uid=s.account.id;
 if(!amount||!allowedMethods.has(method)||!clean(receiptKey,500)||!Number.isSafeInteger(expectedAmountPiastres))fail('INVALID_SUBSCRIPTION',400);
 if(amount!==expectedAmountPiastres)fail('PRICE_CHANGED');
 if(!receiptKey.startsWith('runtime/subscription-receipts/'+uid+'/'))fail('RECEIPT_RECONCILIATION_REQUIRED');
 const role=accountRole(s.account),profile=await db.prepare('SELECT role,academy_id,is_active FROM profiles WHERE id=?').bind(uid).first();
 if(!profile||!['member','admin','super_admin'].includes(role))fail('PROFILE_REQUIRED',403);
 const academy=kind==='academy'?profile.academy_id:null;
 if(kind==='academy'&&(role!=='admin'||profile.role!=='admin'||!profile.is_active||!uuid(academy)))fail('ACADEMY_OWNER_REQUIRED',403);
 const scope=kind==='academy'?'academy:'+academy:'member:'+uid;
 const previous=async()=>{const p=await db.prepare('SELECT * FROM playza_native_subscription_payments WHERE receipt_key=?').bind(receiptKey).first();if(!p)return null;
  if(p.user_id!==uid||p.scope_key!==scope||p.kind!==kind||p.plan!==plan||p.billing_cycle!==billingCycle||p.method!==method||p.amount_piastres!==amount)fail('RECEIPT_ALREADY_CLAIMED');
  const row=await rowById(db,p.subscription_id);if(!row||row.receipt_status!==payStatus(p.status))fail('SUBSCRIPTION_RECONCILIATION_REQUIRED');return {id:p.subscription_id,status:row.receipt_status,replayed:true};
 };
 const old=await previous();if(old)return old;
 const state=await availability(db,s);if(!state.allowed[kind])fail('SUBSCRIPTION_NOT_AVAILABLE',403);if(state.pending[kind])fail('SUBSCRIPTION_CONFLICT_OR_EXISTING_PENDING');
 const id=crypto.randomUUID(),now=new Date().toISOString(),row={id,user_id:uid,receipt_url:receiptKey};
 const {meta}=await receiptProof(db,bucket,row);
 try{await db.batch([guard(db,s),check(db,'SELECT count(*) FROM profiles WHERE id=? AND role IS ? AND academy_id IS ?',uid,profile.role,profile.academy_id),
  ...(academy?[ownerGuard(db,uid,academy),check(db,'SELECT count(*) FROM academies WHERE id=?',academy)]:[check(db,"SELECT count(*) FROM profiles WHERE id=? AND NOT(coalesce(member_plan,'free')='premium' AND premium_expires_at IS NULL)",uid)]),
  check(db,"SELECT CASE WHEN count(*)=0 THEN 1 ELSE 0 END FROM plan_subscriptions WHERE kind=? AND receipt_status='pending' AND "+(academy?'academy_id=?':'user_id=?'),kind,academy??uid),
  proofGuard(db,row,meta),
  db.prepare("INSERT INTO plan_subscriptions(id,user_id,academy_id,kind,plan,billing_cycle,amount,method,receipt_url,receipt_status,created_at) VALUES(?,?,?,?,?,?,?,?,?,'pending',?)").bind(id,uid,academy,kind,plan,billingCycle,amount/100,method,receiptKey,now),
  db.prepare('INSERT INTO playza_runtime_receipt_claims(object_key,participant_id,user_id) VALUES(?,?,?)').bind(receiptKey,id,uid),
  db.prepare("INSERT INTO playza_native_subscription_payments(subscription_id,user_id,academy_id,scope_key,kind,plan,billing_cycle,method,amount_piastres,receipt_key,receipt_sha256,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,'pending',?)").bind(id,uid,academy,scope,kind,plan,billingCycle,method,amount,receiptKey,meta.sha256,now)
 ]);}catch{const result=await previous();if(result)return result;fail('SUBSCRIPTION_CONFLICT_OR_EXISTING_PENDING');}
 return {id,status:'pending',replayed:false};
}
async function review(db,bucket,s,input){
 if(!isPlatformAdmin(s.account))fail('ADMIN_REQUIRED',403);
 const {subscriptionId,decision}=input,approve=decision==='approved',reference=clean(input.paymentReference),reason=clean(input.reason,500);
 if(!uuid(subscriptionId)||!['approved','rejected'].includes(decision)|| (approve?input.confirmedPayment!==true||!reference||!Number.isSafeInteger(input.confirmedAmountPiastres):input.confirmedNoPayment!==true||!reason||reference||input.confirmedPayment===true))fail('PAYMENT_CONFIRMATION_REQUIRED',400);
 const r=await rowById(db,subscriptionId),p=await nativePayment(db,subscriptionId);
 if(!r)fail('NOT_FOUND',404);if(!p)fail('LEGACY_SUBSCRIPTION_RECONCILIATION_REQUIRED');
 if(p.status!=='pending'){if(p.status===decision&&r.receipt_status===payStatus(decision)&&(approve?p.payment_reference===reference&&p.amount_piastres===input.confirmedAmountPiastres:p.review_reason===reason))return {ok:true,replayed:true,status:r.receipt_status};fail('PAYMENT_ALREADY_REVIEWED');}
 if(r.receipt_status!=='pending'||r.user_id!==p.user_id||r.academy_id!==p.academy_id||r.kind!==p.kind||r.plan!==p.plan||r.billing_cycle!==p.billing_cycle||r.method!==p.method||r.receipt_url!==p.receipt_key||Math.round(Number(r.amount)*100)!==p.amount_piastres||approve&&input.confirmedAmountPiastres!==p.amount_piastres)fail('SUBSCRIPTION_RECONCILIATION_REQUIRED');
 const {meta}=await receiptProof(db,bucket,r,true);if(meta.sha256!==p.receipt_sha256)fail('RECEIPT_RECONCILIATION_REQUIRED');
 const now=new Date().toISOString(),uid=s.account.id;
 const steps=[guard(db,s,true),check(db,'SELECT count(*) FROM plan_subscriptions WHERE id=? AND user_id=? AND academy_id IS ? AND kind=? AND plan=? AND billing_cycle=? AND amount IS ? AND method=? AND receipt_url=? AND receipt_status=\'pending\'',r.id,r.user_id,r.academy_id,r.kind,r.plan,r.billing_cycle,r.amount,r.method,r.receipt_url),
  check(db,"SELECT count(*) FROM playza_native_subscription_payments WHERE subscription_id=? AND status='pending' AND receipt_sha256=? AND amount_piastres=? AND receipt_key=?",r.id,meta.sha256,p.amount_piastres,r.receipt_url),proofGuard(db,r,meta),
  check(db,'SELECT count(*) FROM playza_runtime_receipt_claims WHERE object_key=? AND participant_id=? AND user_id=?',r.receipt_url,r.id,r.user_id),
  check(db,"SELECT CASE WHEN count(*)=0 THEN 1 ELSE 0 END FROM kashier_orders WHERE mode='live' AND kind='subscription' AND target_id=? AND status IN('pending','processing','paid','review_required')",r.id)
 ];
 if(approve){
  const profile=await db.prepare('SELECT member_plan,premium_expires_at,role,academy_id FROM profiles WHERE id=?').bind(r.user_id).first();if(!profile)fail('SUBSCRIPTION_PROFILE_REQUIRED');
  if(r.kind==='member'){
   const expiry=profile.member_plan==='premium'&&profile.premium_expires_at==null?null:extendSubscriptionExpiry(profile.premium_expires_at,r.billing_cycle);
   steps.push(check(db,'SELECT count(*) FROM profiles WHERE id=? AND member_plan IS ? AND premium_expires_at IS ?',r.user_id,profile.member_plan,profile.premium_expires_at),
    db.prepare("UPDATE profiles SET member_plan='premium',premium_expires_at=? WHERE id=?").bind(expiry,r.user_id));
  }else{
   if(!uuid(r.academy_id))fail('SUBSCRIPTION_ACADEMY_REQUIRED');
   const a=await db.prepare('SELECT plan,is_trial,trial_ends_at FROM academies WHERE id=?').bind(r.academy_id).first();if(!a)fail('SUBSCRIPTION_ACADEMY_REQUIRED');
   steps.push(ownerGuard(db,r.user_id,r.academy_id),check(db,'SELECT count(*) FROM academies WHERE id=? AND plan IS ? AND is_trial IS ? AND trial_ends_at IS ?',r.academy_id,a.plan,a.is_trial,a.trial_ends_at),
    db.prepare('UPDATE academies SET plan=?,is_trial=0,trial_ends_at=NULL WHERE id=?').bind(r.plan,r.academy_id));
  }
 }
 steps.push(db.prepare('UPDATE playza_native_subscription_payments SET status=?,reviewer_id=?,reviewed_at=?,payment_reference=?,review_reason=? WHERE subscription_id=?').bind(decision,uid,now,approve?reference:null,approve?null:reason,r.id),
 db.prepare('UPDATE plan_subscriptions SET receipt_status=?,reviewed_by=?,reviewed_at=? WHERE id=?').bind(payStatus(decision),uid,now,r.id),
 db.prepare("INSERT INTO notifications(id,recipient_id,type,title,body,link,is_read,created_at) VALUES(?,?,?,?,?,'/checkout',0,?)").bind(crypto.randomUUID(),r.user_id,approve?'subscription_verified':'subscription_rejected',approve?'Payment verified':'Payment rejected',approve?'Your Playza subscription payment was confirmed.':reason,now));
 try{await db.batch(steps)}catch{fail('SUBSCRIPTION_REVIEW_CONFLICT')}
 return {ok:true,status:payStatus(decision)};
}
async function receipt(db,bucket,s,input){
 if(!uuid(input.subscriptionId))fail('NOT_FOUND',404);
 const row=await rowById(db,input.subscriptionId);if(!row||row.user_id!==s.account.id&&!isPlatformAdmin(s.account))fail('NOT_FOUND',404);
 const p=await nativePayment(db,row.id),{meta,bytes}=p?await receiptProof(db,bucket,row,true):await legacyProof(db,bucket,row);
 if(p&&meta.sha256!==p.receipt_sha256)fail('RECEIPT_RECONCILIATION_REQUIRED');
 return new Response(bytes,{headers:{'content-type':meta.content_type,'cache-control':'private, no-store','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'",'referrer-policy':'no-referrer','content-disposition':'inline'}});
}
export async function uploadPlatformSubscriptionReceipt(db,bucket,s,request){
 if(!bucket)fail('RECEIPT_STORAGE_UNAVAILABLE',503);
 const state=await availability(db,s);
 if(!state.allowed.member&&!state.allowed.academy)fail('SUBSCRIPTION_NOT_AVAILABLE',403);
 if((!state.allowed.member||state.pending.member)&&(!state.allowed.academy||state.pending.academy))fail('SUBSCRIPTION_CONFLICT_OR_EXISTING_PENDING');
 const window=Math.floor(Date.now()/3600000);
 const rate=await db.prepare('INSERT INTO playza_runtime_login_limits(bucket_key,bucket_start,attempts) VALUES(?,?,1) ON CONFLICT(bucket_key,bucket_start) DO UPDATE SET attempts=attempts+1 RETURNING attempts').bind('subscription-upload:'+s.account.id,window).first();
 if(rate.attempts>20)fail('TOO_MANY_ATTEMPTS',429);
 return uploadReceipt(db,bucket,s.account,request,'subscription-receipts');
}
export async function platformSubscriptions(db,bucket,s,input){
 if(input.action==='list')return list(db,s,false,input);
 if(input.action==='availability')return availability(db,s);
 if(input.action==='admin-list')return list(db,s,true,input);
 if(input.action==='purchase')return purchase(db,bucket,s,input);
 if(input.action==='review')return review(db,bucket,s,input);
 if(input.action==='receipt')return receipt(db,bucket,s,input);
 fail('INVALID_ACTION',400);
}
