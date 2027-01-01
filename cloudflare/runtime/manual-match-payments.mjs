import {ApiError,uuid,isPlatformAdmin,accountAllowed,sha256} from './security.mjs';
import {cairoStart,piastres,reservationPlan} from './games.mjs';
import {bookWithWallet,requestCancellation} from './wallet.mjs';
import {accountFreeBooking} from './account-free-booking.mjs';
const fail=(code,status=409)=>{throw new ApiError(status,code);};
const now=()=>new Date().toISOString();
const receiptReviewReference=id=>'internal-receipt-review:'+id;
const clean=(v,max=200)=>typeof v==='string'&&v.trim().length<=max?v.trim():'';
const assert=(db,sql,...args)=>db.prepare('INSERT OR REPLACE INTO playza_runtime_assert(id,ok) VALUES(1,('+sql+'))').bind(...args);
const active="json_extract(u.record_json,'$.deleted_at') IS NULL AND (json_extract(u.record_json,'$.banned_until') IS NULL OR julianday(json_extract(u.record_json,'$.banned_until'))<=julianday('now')) AND coalesce(json_extract(u.record_json,'$.is_anonymous'),0)=0";
const groupMatch="id=? AND game_id IS ? AND member_id IS ? AND sponsor_participant_id IS ? AND role IS ? AND is_waitlisted IS ? AND share_amount IS ? AND pay_status IS ? AND pay_method IS ? AND pay_receipt_url IS ?";
const membership=p=>[p.id,p.game_id,p.member_id,p.sponsor_participant_id,p.role,p.is_waitlisted,p.share_amount,p.pay_status,p.pay_method,p.pay_receipt_url];
const activeSession=(db,s,admin=false)=>assert(db,`SELECT count(*) FROM playza_runtime_sessions s JOIN _playza_auth_users u ON u.id=s.user_id WHERE s.user_id=? AND s.token_hash=? AND s.revoked_at IS NULL AND ${active}${admin?" AND lower(json_extract(u.record_json,'$.email'))=? AND json_extract(u.record_json,'$.email_confirmed_at') IS NOT NULL":''}`,s.account.id,s.hash,...(admin?[s.account.email.toLowerCase()]:[]));
const future=game=>!!game&&['open','full'].includes(game.status)&&cairoStart(game.game_date,game.start_time)>Date.now();
const gameGuard=(db,g)=>assert(db,"SELECT count(*) FROM friendly_games WHERE id=? AND status IN('open','full') AND game_date IS ? AND start_time IS ? AND creator_id IS ?",g.id,g.game_date,g.start_time,g.creator_id);
const safeGroupGuard=(db,root,rows)=>[
 assert(db,"SELECT CASE WHEN count(*)=? THEN 1 ELSE 0 END FROM friendly_game_participants WHERE sponsor_participant_id=?",rows.length-1,root.id),
 ...rows.map(p=>assert(db,'SELECT count(*) FROM friendly_game_participants WHERE '+groupMatch,...membership(p))),
];
const seatUpdate=(db,gid)=>db.prepare("UPDATE friendly_games SET status=CASE WHEN (SELECT count(*) FROM friendly_game_participants p WHERE p.game_id=friendly_games.id AND p.is_waitlisted=0)>=max_players THEN 'full' ELSE 'open' END WHERE id=? AND status IN('open','full')").bind(gid);
const noCard=async(db,uid,gid,id=null)=>{
 // Never accept an additional manual receipt while a live card settlement
 // exists or remains ambiguous, even if the corresponding participant vanished.
 const card=await db.prepare("SELECT id FROM kashier_orders WHERE mode='live' AND kind='share' AND user_id=? AND status IN('pending','processing','paid','review_required') AND (target_id=? OR json_extract(CASE WHEN json_valid(details) THEN details ELSE '{}' END,'$.game_id')=?) LIMIT 1").bind(uid,id,gid).first();
 if(card)fail('CARD_PAYMENT_RECONCILIATION_REQUIRED');
};
const cardGuard=(db,uid,gid,id=null)=>assert(db,"SELECT CASE WHEN count(*)=0 THEN 1 ELSE 0 END FROM kashier_orders WHERE mode='live' AND kind='share' AND user_id=? AND status IN('pending','processing','paid','review_required') AND (target_id=? OR json_extract(CASE WHEN json_valid(details) THEN details ELSE '{}' END,'$.game_id')=?)",uid,id,gid);
async function receiptMetadata(db,key,uid){
 const meta=await db.prepare('SELECT u.object_key,u.owner_id,u.byte_length,u.content_type,h.sha256 FROM playza_runtime_uploads u LEFT JOIN playza_runtime_receipt_hashes h ON h.object_key=u.object_key AND h.owner_id=u.owner_id WHERE u.object_key=? AND u.owner_id=?').bind(key,uid).first();
 if(!meta||!Number.isInteger(meta.byte_length)||meta.byte_length<=0||meta.byte_length>5*1024*1024||!['image/jpeg','image/png','image/webp'].includes(meta.content_type))fail('OWN_RECEIPT_REQUIRED',403);
 return meta;
}
const actualReceipt=async(bucket,key,meta)=>{
 if(!bucket)fail('RECEIPT_STORAGE_UNAVAILABLE',503);
 const object=await bucket.get(key);
 if(!object)fail('RECEIPT_NOT_FOUND');
 // Native uploads have hashes, imported receipt metadata must include the
 // same verified digest at migration/reconciliation before reviews activate.
 if(!meta.sha256)fail('RECEIPT_RECONCILIATION_REQUIRED');
 const bytes=typeof object.arrayBuffer==='function'?new Uint8Array(await object.arrayBuffer()):object.body instanceof Uint8Array?object.body:null;
 if(!bytes||bytes.length!==meta.byte_length||await sha256(bytes)!==meta.sha256)fail('RECEIPT_RECONCILIATION_REQUIRED');
};
export async function nativeMatchBook(db,bucket,session,input){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['gameId','requestId','inviteCode','guests','paymentMethod','receiptKey','expectedAmountPiastres'].includes(k)))fail('INVALID_BOOKING',400);
 if(!uuid(input.gameId)||!uuid(input.requestId))fail('INVALID_BOOKING',400);
 if(input.paymentMethod==='wallet'){
  if(input.receiptKey)fail('INVALID_BOOKING',400);
  const {paymentMethod,receiptKey,...walletInput}=input;return bookWithWallet(db,session,walletInput);
 }
 if(input.paymentMethod===null||input.paymentMethod===undefined){
  if(input.receiptKey||input.expectedAmountPiastres!==0)fail('INVALID_BOOKING',400);
  const {paymentMethod,receiptKey,expectedAmountPiastres,...free}=input;const plan=await reservationPlan(db,session.account,free);if(plan.previous){if(!await db.prepare('SELECT id FROM friendly_game_participants WHERE id=? AND member_id=?').bind(plan.previous.participant_id,session.account.id).first())fail('BOOKING_ALREADY_CANCELLED');return {participantId:plan.previous.participant_id,replayed:true};}if(!plan.game.host_pays||plan.amountPiastres!==0)fail('PAYMENT_REQUIRED');try{await db.batch([activeSession(db,session),...plan.commands]);}catch(error){if(/GAME_FULL/.test(String(error)))fail('GAME_FULL');fail('BOOKING_CONFLICT');}return {participantId:plan.id,replayed:false};
 }
 if(!['instapay','e_wallet'].includes(input.paymentMethod)||!clean(input.receiptKey,500)||!Number.isSafeInteger(input.expectedAmountPiastres)||input.expectedAmountPiastres<=0)fail('INVALID_BOOKING',400);
 const {expectedAmountPiastres,...booking}=input;
 const plan=await reservationPlan(db,session.account,booking);
 if(plan.previous){const payment=await db.prepare('SELECT status,amount_piastres FROM playza_manual_match_payments WHERE participant_id=? AND user_id=?').bind(plan.previous.participant_id,session.account.id).first();
  if(payment?.amount_piastres!==expectedAmountPiastres)fail('PRICE_CHANGED');
  if(payment.status==='rejected'||!await db.prepare('SELECT id FROM friendly_game_participants WHERE id=?').bind(plan.previous.participant_id).first())fail('BOOKING_ALREADY_CANCELLED');
  return {participantId:plan.previous.participant_id,replayed:true,paymentStatus:payment.status};
 }
 if(plan.game.host_pays||plan.amountPiastres!==expectedAmountPiastres||plan.amountPiastres>1000000000)fail('PRICE_CHANGED');
 const meta=await receiptMetadata(db,input.receiptKey,session.account.id);await actualReceipt(bucket,input.receiptKey,meta);
 await noCard(db,session.account.id,plan.game.id);
 try{await db.batch([activeSession(db,session),cardGuard(db,session.account.id,plan.game.id),...plan.commands,
  db.prepare("INSERT INTO playza_manual_match_payments(participant_id,game_id,user_id,method,receipt_key,receipt_sha256,amount_piastres,status,created_at) VALUES(?,?,?,?,?,?,?,'pending',?)").bind(plan.id,plan.game.id,session.account.id,input.paymentMethod,input.receiptKey,meta.sha256,plan.amountPiastres,plan.now)
 ]);}catch(error){
  const previous=await db.prepare('SELECT * FROM playza_runtime_booking_requests WHERE user_id=? AND request_id=?').bind(session.account.id,plan.requestId).first();
  if(previous?.input_hash===plan.inputHash){const payment=await db.prepare('SELECT status,amount_piastres FROM playza_manual_match_payments WHERE participant_id=?').bind(previous.participant_id).first();if(payment?.amount_piastres===expectedAmountPiastres&&payment.status!=='rejected'&&await db.prepare('SELECT id FROM friendly_game_participants WHERE id=?').bind(previous.participant_id).first())return {participantId:previous.participant_id,replayed:true,paymentStatus:payment.status};}
  if(/GAME_FULL/.test(String(error)))fail('GAME_FULL');
  fail('BOOKING_CONFLICT_OR_RECEIPT_USED');
 }
 return {participantId:plan.id,replayed:false,paymentStatus:'pending'};
}
async function group(db,pid){
 const root=await db.prepare('SELECT * FROM friendly_game_participants WHERE id=?').bind(pid).first();
 if(!root)fail('PARTICIPANT_NOT_FOUND',404);
 const game=await db.prepare('SELECT * FROM friendly_games WHERE id=?').bind(root.game_id).first();
 if(!game)fail('GAME_NOT_FOUND',404);
 const guests=await db.prepare('SELECT * FROM friendly_game_participants WHERE sponsor_participant_id=? ORDER BY id').bind(root.id).all();
 if(guests.results.length>20||guests.results.some(p=>p.game_id!==root.game_id||p.member_id!==null))fail('AMBIGUOUS_GROUP');
 return {root,game,rows:[root,...guests.results]};
}
const organizerPayment=(root,game,rows)=>root.role==='organizer'&&root.member_id===game.creator_id&&rows.length===1&&piastres(root.share_amount)===piastres(game.host_pays?game.host_total:game.share_price);
async function pendingPayment(db,bucket,pid,verifyFile=true){
 const result=await group(db,pid),{root,game,rows}=result;
 const organizer=organizerPayment(root,game,rows);
 if(!uuid(root.member_id)||(!organizer&&root.role!=='player')||root.sponsor_participant_id!==null||root.is_waitlisted!==0||root.pay_status!=='pending'||!['instapay','e_wallet'].includes(root.pay_method)||!clean(root.pay_receipt_url,500)||(!organizer&&game.host_pays!==0))fail('NOT_PENDING_SHARE_PAYMENT');
 const share=piastres(root.share_amount);if(share<=0||rows.some(p=>p.role!==root.role||p.pay_status!=='pending'||p.pay_method!==root.pay_method||p.pay_receipt_url!==root.pay_receipt_url||p.is_waitlisted!==0||piastres(p.share_amount)!==share))fail('AMBIGUOUS_GROUP');
 const total=share*rows.length;if(!Number.isSafeInteger(total)||total>1000000000)fail('INVALID_PRICE');
 const meta=await receiptMetadata(db,root.pay_receipt_url,root.member_id);
 if(verifyFile)await actualReceipt(bucket,root.pay_receipt_url,meta);
 if(!meta.sha256)fail('RECEIPT_RECONCILIATION_REQUIRED');
 const duplicate=await db.prepare('SELECT id FROM friendly_game_participants WHERE pay_receipt_url=? AND id<>? AND (sponsor_participant_id IS NULL OR sponsor_participant_id<>?) LIMIT 1').bind(root.pay_receipt_url,root.id,root.id).first();if(duplicate)fail('AMBIGUOUS_RECEIPT');
 const claim=await db.prepare('SELECT user_id,participant_id FROM playza_runtime_receipt_claims WHERE object_key=?').bind(root.pay_receipt_url).first();
 if(claim&&(claim.user_id!==root.member_id||claim.participant_id!==root.id))fail('AMBIGUOUS_RECEIPT');
 const existing=await db.prepare('SELECT * FROM playza_manual_match_payments WHERE participant_id=?').bind(root.id).first();
 if(existing&&(existing.status!=='pending'||existing.user_id!==root.member_id||existing.game_id!==game.id||existing.method!==root.pay_method||existing.receipt_key!==root.pay_receipt_url||existing.amount_piastres!==total||existing.receipt_sha256!==meta.sha256))fail('PAYMENT_RECONCILIATION_REQUIRED');
 await noCard(db,root.member_id,game.id,root.id);
 return {...result,meta,total,existing,claim,organizer};
}
export async function nativeReviewList(db,bucket,session){
 if(!isPlatformAdmin(session.account))fail('ADMIN_REQUIRED',403);
 const rows=(await db.prepare("SELECT p.id,g.title,p.player_name,p.pay_method,p.pay_receipt_url,p.share_amount,p.game_id,p.member_id,p.joined_at,g.game_date,g.start_time,c.requested_at FROM friendly_game_participants p JOIN friendly_games g ON g.id=p.game_id LEFT JOIN playza_wallet_cancellation_requests c ON c.participant_id=p.id WHERE p.member_id IS NOT NULL AND p.sponsor_participant_id IS NULL AND p.pay_status='pending' AND p.pay_method IN('instapay','e_wallet') ORDER BY p.joined_at DESC LIMIT 100").all()).results;
 const payments=[];
 for(const row of rows){try{const q=await pendingPayment(db,bucket,row.id,false);payments.push({participantId:row.id,userId:row.member_id,title:row.title,playerName:row.player_name,receiptKey:row.pay_receipt_url,method:row.pay_method,amountPiastres:q.total,players:q.rows.length,kind:q.organizer?'organizer':'share',requestedAt:row.requested_at,createdAt:row.joined_at,gameDate:row.game_date,startTime:row.start_time,reviewable:true});}
 catch(error){if(!(error instanceof ApiError))throw error;payments.push({participantId:row.id,userId:row.member_id,title:row.title,playerName:row.player_name,receiptKey:null,method:row.pay_method,requestedAt:row.requested_at,createdAt:row.joined_at,gameDate:row.game_date,startTime:row.start_time,reviewable:false,blocker:error.code});}}
 const audit=(await db.prepare("SELECT participant_id,game_id,user_id,method,receipt_key,amount_piastres,status,created_at,reviewed_at,reviewed_by,payment_reference,review_reason FROM playza_manual_match_payments ORDER BY created_at DESC LIMIT 100").all()).results;
 // A read-only projection of migrated payment history. Group guests under the
 // payer; prefer the immutable native audit when present, including rejected
 // bookings whose participant no longer exists. No settlement inference.
 const history=(await db.prepare(`WITH history AS (
  SELECT a.participant_id id,a.game_id,coalesce(p.player_name,u.name) player_name,g.title,
   a.amount_piastres,a.method,a.status,a.created_at,a.reviewed_at,CASE WHEN a.payment_reference='internal-receipt-review:'||a.participant_id THEN NULL ELSE a.payment_reference END payment_reference,
   CASE WHEN r.id IS NOT NULL THEN 'rent' WHEN p.role='organizer' THEN 'organizer' ELSE 'share' END kind,0 historical,
   CASE WHEN a.receipt_key IS NOT NULL THEN 1 ELSE 0 END has_receipt
  FROM playza_manual_match_payments a LEFT JOIN friendly_game_participants p ON p.id=a.participant_id
  LEFT JOIN friendly_game_rent_payments r ON r.id=a.participant_id
  LEFT JOIN profiles u ON u.id=a.user_id LEFT JOIN friendly_games g ON g.id=a.game_id
  UNION ALL
  SELECT p.id,p.game_id,coalesce(p.player_name,u.name),g.title,
   CAST(round((coalesce(p.share_amount,0)+coalesce((SELECT sum(x.share_amount) FROM friendly_game_participants x WHERE x.sponsor_participant_id=p.id AND x.game_id=p.game_id),0))*100) AS INTEGER),
   p.pay_method,p.pay_status,p.joined_at,NULL,NULL,CASE WHEN p.role='organizer' THEN 'organizer' ELSE 'share' END,1,
   CASE WHEN p.pay_receipt_url IS NOT NULL THEN 1 ELSE 0 END
  FROM friendly_game_participants p LEFT JOIN profiles u ON u.id=p.member_id LEFT JOIN friendly_games g ON g.id=p.game_id
  WHERE p.sponsor_participant_id IS NULL AND (p.pay_method IS NOT NULL OR p.share_amount>0)
   AND (p.pay_status IN('approved','rejected','pending') OR p.pay_method='kashier')
   AND NOT EXISTS(SELECT 1 FROM playza_manual_match_payments a WHERE a.participant_id=p.id)
  UNION ALL
  SELECT r.id,r.game_id,u.name,g.title,CAST(round(r.amount*100) AS INTEGER),r.pay_method,r.pay_status,r.created_at,NULL,NULL,'rent',1,
   CASE WHEN r.pay_receipt_url IS NOT NULL THEN 1 ELSE 0 END
  FROM friendly_game_rent_payments r LEFT JOIN profiles u ON u.id=r.member_id LEFT JOIN friendly_games g ON g.id=r.game_id
  WHERE NOT EXISTS(SELECT 1 FROM playza_manual_match_payments a WHERE a.participant_id=r.id)
 ) SELECT * FROM history ORDER BY created_at DESC,id DESC LIMIT 201`).all()).results;
 return {payments:[...payments,...await nativeRentList(db,bucket,session)],audit,history:history.slice(0,200),historyHasMore:history.length>200};
}
export async function nativeReviewPayment(db,bucket,session,input){
 if(!isPlatformAdmin(session.account))fail('ADMIN_REQUIRED',403);
 if(!input||!uuid(input.participantId)||!['approved','rejected'].includes(input.decision)||Object.keys(input).some(k=>!['participantId','decision','confirmedAmountPiastres','confirmedPayment','confirmedNoPayment','paymentReference','reason','receiptReview'].includes(k)))fail('INVALID_REVIEW',400);
 const approve=input.decision==='approved',receiptReview=input.receiptReview===true,providedReference=clean(input.paymentReference);
 // One-click review is an explicit admin attestation, not a provider settlement.
 // The reserved internal ID satisfies the immutable audit schema without inventing a bank reference.
 if(input.receiptReview!==undefined&&input.receiptReview!==true||receiptReview&&(!approve||input.paymentReference!==undefined||input.reason!==undefined)||providedReference.toLowerCase().startsWith('internal-receipt-review:'))fail('INVALID_REVIEW',400);
 const reference=receiptReview?receiptReviewReference(input.participantId):providedReference;
 const reason=receiptReview?'Admin receipt approval; actual bank transfer reference not recorded':clean(input.reason,500);
 if(approve?input.confirmedPayment!==true||!reference||!Number.isSafeInteger(input.confirmedAmountPiastres)||input.confirmedAmountPiastres<=0:input.confirmedNoPayment!==true||!reason||reference||input.confirmedPayment===true)fail('PAYMENT_CONFIRMATION_REQUIRED',400);
 const previous=await db.prepare('SELECT * FROM playza_manual_match_payments WHERE participant_id=?').bind(input.participantId).first();
 if(previous&&previous.status!=='pending'){
  if(previous.status===input.decision&&previous.payment_reference===(reference||null)&&(!approve||previous.amount_piastres===input.confirmedAmountPiastres))return {ok:true,replayed:true,status:previous.status};
  fail('PAYMENT_ALREADY_REVIEWED');
 }
 if(await db.prepare('SELECT id FROM friendly_game_rent_payments WHERE id=?').bind(input.participantId).first())return nativeReviewRent(db,bucket,session,input,reference,reason);
 const {root,game,rows,meta,total,existing,claim,organizer}=await pendingPayment(db,bucket,input.participantId);
 // Never confirm a late payment silently after the scheduled match ended.
 // Retain it for manual reconciliation; rejection is only for confirmed no funds.
 if(approve&&!future(game))fail('GAME_ALREADY_STARTED_RECONCILE_PAYMENT');
 if(approve&&input.confirmedAmountPiastres!==total)fail('PAYMENT_AMOUNT_MISMATCH');
 const time=now(),commands=[activeSession(db,session,true),...safeGroupGuard(db,root,rows),cardGuard(db,root.member_id,game.id,root.id),
 assert(db,"SELECT count(*) FROM playza_runtime_uploads u JOIN playza_runtime_receipt_hashes h ON h.object_key=u.object_key AND h.owner_id=u.owner_id WHERE u.object_key=? AND u.owner_id=? AND h.sha256=?",root.pay_receipt_url,root.member_id,meta.sha256),
 assert(db,"SELECT CASE WHEN count(*)=0 THEN 1 ELSE 0 END FROM friendly_game_participants WHERE pay_receipt_url=? AND id<>? AND (sponsor_participant_id IS NULL OR sponsor_participant_id<>?)",root.pay_receipt_url,root.id,root.id)];
 if(approve)commands.push(gameGuard(db,game));
 if(organizer)commands.push(assert(db,'SELECT count(*) FROM friendly_games WHERE id=? AND creator_id=? AND host_pays IS ? AND share_price IS ? AND host_total IS ?',game.id,root.member_id,game.host_pays,game.share_price,game.host_total));
 if(!claim)commands.push(db.prepare('INSERT INTO playza_runtime_receipt_claims(object_key,participant_id,user_id) VALUES(?,?,?)').bind(root.pay_receipt_url,root.id,root.member_id));
 if(!existing)commands.push(db.prepare("INSERT INTO playza_manual_match_payments(participant_id,game_id,user_id,method,receipt_key,receipt_sha256,amount_piastres,status,created_at) VALUES(?,?,?,?,?,?,?,'pending',?)").bind(root.id,game.id,root.member_id,root.pay_method,root.pay_receipt_url,meta.sha256,total,root.joined_at??time));
 commands.push(db.prepare("UPDATE playza_manual_match_payments SET status=?,reviewed_at=?,reviewed_by=?,payment_reference=?,review_reason=? WHERE participant_id=? AND status='pending' AND amount_piastres=?").bind(input.decision,time,session.account.id,reference||null,reason||null,root.id,total),assert(db,'SELECT changes()'));
 if(approve)commands.push(db.prepare("UPDATE friendly_game_participants SET pay_status='approved' WHERE id=? OR sponsor_participant_id=?").bind(root.id,root.id),assert(db,'SELECT CASE WHEN changes()=? THEN 1 ELSE 0 END',rows.length));
 else commands.push(db.prepare("DELETE FROM friendly_game_participants WHERE sponsor_participant_id=?").bind(root.id),assert(db,'SELECT CASE WHEN changes()=? THEN 1 ELSE 0 END',rows.length-1),db.prepare("DELETE FROM friendly_game_participants WHERE id=?").bind(root.id),assert(db,'SELECT changes()'),seatUpdate(db,game.id));
 if(organizer&&!approve)commands.push(assert(db,"SELECT CASE WHEN count(*)=0 THEN 1 ELSE 0 END FROM friendly_game_rent_payments WHERE game_id=? AND pay_status IN('pending','approved')",game.id));
 if(organizer&&approve)commands.push(db.prepare('UPDATE friendly_games SET creation_payment_approved=1 WHERE id=?').bind(game.id));
 // Rejected organizer draft is cancelled only if all liabilities are absent;
 // a submitted top-up or other paid record requires reconciliation.
 if(organizer&&!approve)commands.push(db.prepare("UPDATE friendly_games SET creation_payment_approved=0,status='cancelled' WHERE id=? AND NOT EXISTS(SELECT 1 FROM friendly_game_rent_payments r WHERE r.game_id=? AND r.pay_status IN('pending','approved')) AND NOT EXISTS(SELECT 1 FROM friendly_game_participants p WHERE p.game_id=? AND (p.pay_receipt_url IS NOT NULL OR p.pay_method IS NOT NULL OR (p.pay_status='approved' AND p.share_amount>0)))").bind(game.id,game.id,game.id));
 commands.push(db.prepare("INSERT INTO notifications(id,recipient_id,type,title,body,link,is_read,created_at) VALUES(?,?,'game_fee_reviewed',?,?, '/dashboard/my-games',0,?)").bind(crypto.randomUUID(),root.member_id,approve?'Game payment approved':'Game payment rejected',approve?'Your match booking payment was verified.':'The administrator verified no payment was received; the booking was removed.',time),
 db.prepare("INSERT INTO playza_runtime_outbox(event_key,event_type,payload,created_at) VALUES(?,'payment_reviewed',?,?)").bind('manual-review:'+root.id,JSON.stringify({participantId:root.id,gameId:game.id,userId:root.member_id,decision:input.decision}),time));
 try{await db.batch(commands);}catch{const replay=await db.prepare('SELECT * FROM playza_manual_match_payments WHERE participant_id=?').bind(root.id).first();if(replay?.status===input.decision&&replay.payment_reference===(reference||null)&&(!approve||replay.amount_piastres===input.confirmedAmountPiastres))return {ok:true,replayed:true,status:replay.status};fail('PAYMENT_REVIEW_CONFLICT');}
 return {ok:true,replayed:false,status:input.decision};
}
export async function nativePayExistingShare(db,bucket,session,input){
 if(!input||!uuid(input.gameId)||!['instapay','e_wallet'].includes(input.paymentMethod)||!clean(input.receiptKey,500)||!Number.isSafeInteger(input.expectedAmountPiastres)||input.expectedAmountPiastres<=0||Object.keys(input).some(k=>!['gameId','paymentMethod','receiptKey','expectedAmountPiastres'].includes(k)))fail('INVALID_BOOKING',400);
 const payer=await db.prepare('SELECT id FROM friendly_game_participants WHERE game_id=? AND member_id=?').bind(input.gameId,session.account.id).first();if(!payer)fail('NOT_PARTICIPANT');
 const {root,game,rows}=await group(db,payer.id);
 const organizer=organizerPayment(root,game,rows);
 if(!future(game)||(!organizer&&root.role!=='player')||root.sponsor_participant_id!==null||root.is_waitlisted!==0||(!organizer&&game.host_pays!==0))fail('EXISTING_UNPAID_SHARE_RECONCILIATION_REQUIRED',501);
 const existing=await db.prepare('SELECT * FROM playza_manual_match_payments WHERE participant_id=?').bind(root.id).first();
 if(existing){if(existing.receipt_key===input.receiptKey&&existing.method===input.paymentMethod&&existing.amount_piastres===input.expectedAmountPiastres&&existing.status!=='rejected')return {ok:true,replayed:true,paymentStatus:existing.status};fail('PAYMENT_ALREADY_SUBMITTED');}
 if(rows.some(p=>p.role!==root.role||p.is_waitlisted!==0||p.pay_status!=='unpaid'||p.pay_method!==null||p.pay_receipt_url!==null||piastres(p.share_amount)<=0||piastres(p.share_amount)!==piastres(root.share_amount)))fail('EXISTING_UNPAID_SHARE_RECONCILIATION_REQUIRED');
 const total=rows.reduce((sum,p)=>sum+piastres(p.share_amount),0);if(total!==input.expectedAmountPiastres||total>1000000000)fail('PRICE_CHANGED');
 const meta=await receiptMetadata(db,input.receiptKey,session.account.id);await actualReceipt(bucket,input.receiptKey,meta);await noCard(db,session.account.id,game.id,root.id);
 const time=now();
 try{await db.batch([activeSession(db,session),gameGuard(db,game),...safeGroupGuard(db,root,rows),cardGuard(db,session.account.id,game.id,root.id),
 db.prepare('INSERT INTO playza_runtime_receipt_claims(object_key,participant_id,user_id) VALUES(?,?,?)').bind(input.receiptKey,root.id,session.account.id),
 db.prepare("INSERT INTO playza_manual_match_payments(participant_id,game_id,user_id,method,receipt_key,receipt_sha256,amount_piastres,status,created_at) VALUES(?,?,?,?,?,?,?,'pending',?)").bind(root.id,game.id,session.account.id,input.paymentMethod,input.receiptKey,meta.sha256,total,time),
 db.prepare("UPDATE friendly_game_participants SET pay_method=?,pay_receipt_url=?,pay_status='pending' WHERE id=? OR sponsor_participant_id=?").bind(input.paymentMethod,input.receiptKey,root.id,root.id),
 assert(db,'SELECT CASE WHEN changes()=? THEN 1 ELSE 0 END',rows.length),db.prepare("INSERT INTO playza_runtime_outbox(event_key,event_type,payload,created_at) VALUES(?,'payment_submitted',?,?)").bind('manual-payment:'+root.id,JSON.stringify({gameId:game.id,userId:session.account.id,participantId:root.id}),time)]);}
 catch{const replay=await db.prepare('SELECT * FROM playza_manual_match_payments WHERE participant_id=?').bind(root.id).first();if(replay?.receipt_key===input.receiptKey&&replay.method===input.paymentMethod&&replay.amount_piastres===total&&replay.status!=='rejected')return {ok:true,replayed:true,paymentStatus:replay.status};fail('PAYMENT_CONFLICT');}
 return {ok:true,replayed:false,paymentStatus:'pending'};
}
async function removeUnpaid(db,session,pid,admin){
 const {root,game,rows}=await group(db,pid);
 if(!future(game)||root.role==='organizer'||root.member_id===game.creator_id)fail('GAME_NOT_JOINABLE');
 if(!admin&&root.member_id!==session.account.id)fail('NOT_FOUND',404);
 if(root.sponsor_participant_id!==null)fail('SPONSORED_GROUP_REQUIRED');
 const safe=p=>p.pay_method===null&&p.pay_receipt_url===null&&((p.pay_status==='approved'&&Number(p.share_amount??0)===0)||p.pay_status==='unpaid');
 if(!rows.every(safe))fail(rows.some(p=>p.pay_status==='pending')?'PAYMENT_REVIEW_REQUIRED':'REFUND_REQUIRED');
 if(!admin&&!root.is_waitlisted&&cairoStart(game.game_date,game.start_time)-Date.now()<24*3600000)fail('CONTACT_ADMIN');
 const commands=[activeSession(db,session,admin),gameGuard(db,game),...safeGroupGuard(db,root,rows),
  ...(root.member_id?[cardGuard(db,root.member_id,game.id,root.id)]:[]),
  db.prepare('DELETE FROM friendly_game_participants WHERE sponsor_participant_id=?').bind(root.id),assert(db,'SELECT CASE WHEN changes()=? THEN 1 ELSE 0 END',rows.length-1),
  db.prepare('DELETE FROM friendly_game_participants WHERE id=?').bind(root.id),assert(db,'SELECT changes()'),seatUpdate(db,game.id),
  db.prepare("INSERT INTO playza_runtime_outbox(event_key,event_type,payload,created_at) VALUES(?,'booking_left',?,?)").bind('left:'+root.id,JSON.stringify({participantId:root.id,gameId:game.id,userId:root.member_id}),now())];
 try{await db.batch(commands);}catch{fail('LEAVE_CONFLICT');}return {ok:true,removed:true};
}
export async function nativeMemberLeave(db,session,input){
 if(!input||!uuid(input.gameId)||Object.keys(input).some(k=>k!=='gameId'))fail('INVALID_GAME',400);
 const root=await db.prepare('SELECT * FROM friendly_game_participants WHERE game_id=? AND member_id=?').bind(input.gameId,session.account.id).first();if(!root)fail('NOT_PARTICIPANT');
 if(root.role==='organizer')return nativeCancelGame(db,session,input);
 if(root.pay_status==='approved'&&root.pay_method!==null)return {...await requestCancellation(db,session,{participantId:root.id}),requested:true};
 if(root.pay_status==='pending'&&root.pay_receipt_url){
  const {game}=await group(db,root.id);if(!future(game)||cairoStart(game.game_date,game.start_time)-Date.now()<24*3600000)fail('CONTACT_ADMIN');
  // The receipt might represent real funds. Queue review, never erase proof.
  await db.batch([activeSession(db,session),gameGuard(db,game),assert(db,'SELECT count(*) FROM friendly_game_participants WHERE '+groupMatch,...membership(root)),
   db.prepare('INSERT OR IGNORE INTO playza_wallet_cancellation_requests(participant_id,user_id,game_id,requested_at) VALUES(?,?,?,?)').bind(root.id,session.account.id,game.id,now())]);return {ok:true,requested:true};
 }
 return removeUnpaid(db,session,root.id,false);
}
export async function nativeAdminRemove(db,session,input){
 if(!isPlatformAdmin(session.account))fail('ADMIN_REQUIRED',403);
 if(!input||Object.keys(input).some(k=>!['participantId','gameId','memberId'].includes(k))||(!uuid(input.participantId)&&!(uuid(input.gameId)&&uuid(input.memberId))))fail('INVALID_GAME',400);
 const pid=input.participantId??(await db.prepare('SELECT id FROM friendly_game_participants WHERE game_id=? AND member_id=?').bind(input.gameId,input.memberId).first())?.id;
 if(!pid)fail('PARTICIPANT_NOT_FOUND',404);return removeUnpaid(db,session,pid,true);
}
export async function nativeCancelGame(db,session,input){
 if(!input||!uuid(input.gameId)||Object.keys(input).some(k=>k!=='gameId'))fail('INVALID_GAME',400);
 const game=await db.prepare('SELECT * FROM friendly_games WHERE id=?').bind(input.gameId).first();
 const admin=isPlatformAdmin(session.account);
 if(!game)fail('GAME_NOT_FOUND',404);
 if(!admin&&game.creator_id!==session.account.id)fail('ADMIN_OR_ORGANIZER_REQUIRED',403);
 if(game.status==='cancelled')return {ok:true,replayed:true};
 if(!future(game))fail('GAME_NOT_JOINABLE');
 try{await db.batch([activeSession(db,session,admin),gameGuard(db,game),
 db.prepare("UPDATE friendly_games SET status='cancelled' WHERE id=? AND status IN('open','full')").bind(game.id),assert(db,'SELECT changes()'),
 db.prepare("INSERT INTO playza_runtime_outbox(event_key,event_type,payload,created_at) VALUES(?,'game_cancelled',?,?)").bind('game-cancel:'+game.id,JSON.stringify({gameId:game.id,actorId:session.account.id}),now())]);}
 catch(error){if(/GAME_HAS_UNRESOLVED_PAYMENTS/.test(String(error)))fail('GAME_HAS_UNRESOLVED_PAYMENTS');fail('CANCELLATION_CONFLICT');}
 return {ok:true,replayed:false};
}
export async function nativeAdminAdd(db,session,input){
 if(!isPlatformAdmin(session.account))fail('ADMIN_REQUIRED',403);
 if(!input||!uuid(input.gameId)||Object.keys(input).some(k=>!['gameId','memberId','name'].includes(k))||((!input.memberId&&!clean(input.name,100))||(input.memberId&&(!uuid(input.memberId)||input.name))))fail('INVALID_GAME',400);
 const game=await db.prepare('SELECT * FROM friendly_games WHERE id=?').bind(input.gameId).first();if(!future(game)||!game.creation_payment_approved)fail('GAME_NOT_JOINABLE');
 let name=clean(input.name,100),memberId=input.memberId||null;
 if(memberId){const p=await db.prepare(`SELECT p.name,p.nickname FROM profiles p JOIN _playza_auth_users u ON u.id=p.id WHERE p.id=? AND ${active}`).bind(memberId).first();if(!p)fail('MEMBER_NOT_FOUND',404);name=clean(p.nickname||p.name,100)||'Member';}
 const id=crypto.randomUUID(),time=now();
 try{await db.batch([activeSession(db,session,true),gameGuard(db,game),
 db.prepare("INSERT INTO friendly_game_participants(id,game_id,member_id,role,joined_at,is_waitlisted,share_amount,pay_method,pay_receipt_url,pay_status,player_name,kickoff_remind_opt_in) VALUES(?,?,?,'player',?,0,0,NULL,NULL,'approved',?,0)").bind(id,game.id,memberId,time,name),
 seatUpdate(db,game.id),db.prepare("INSERT INTO playza_runtime_outbox(event_key,event_type,payload,created_at) VALUES(?,'complimentary_booking_added',?,?)").bind('admin-add:'+id,JSON.stringify({gameId:game.id,participantId:id,adminId:session.account.id}),time)]);
 }catch(error){if(/GAME_FULL/.test(String(error)))fail('GAME_FULL');fail('BOOKING_CONFLICT');}
 return {ok:true,participantId:id};
}
export async function nativeAdminGames(db,session){
 if(!isPlatformAdmin(session.account))fail('ADMIN_REQUIRED',403);
 const games=(await db.prepare("SELECT id,title,game_date,start_time,status,max_players FROM friendly_games WHERE status IN('open','full') AND game_date>=date('now','-1 day') ORDER BY game_date,start_time,id LIMIT 50").all()).results;
 const list=[];
 for(const g of games){if(!future(g))continue;const participants=(await db.prepare('SELECT id,member_id,player_name,role,sponsor_participant_id,pay_status,pay_method,share_amount,is_waitlisted FROM friendly_game_participants WHERE game_id=? ORDER BY joined_at,id').bind(g.id).all()).results;list.push({...g,participants});}
 return {games:list};
}

const rentBalanceSQL=`SELECT max(0,min(round(g.booking_total*100),round(g.booking_total*100)-
 coalesce((SELECT sum(round(max(0,min(g.share_price,coalesce(p.share_amount,g.share_price)))*100)) FROM friendly_game_participants p WHERE p.game_id=g.id AND p.is_waitlisted=0 AND p.pay_status IN('pending','approved')),0)
 -coalesce((SELECT sum(round(max(0,r.amount)*100)) FROM friendly_game_rent_payments r WHERE r.game_id=g.id AND r.pay_status IN('pending','approved')),0))) AS amount FROM friendly_games g WHERE g.id=? AND g.host_pays=0 AND g.booking_total>0 AND g.pricing_version=2 AND g.status IN('open','full')`;
const rentCardSQL="SELECT CASE WHEN count(*)=0 THEN 1 ELSE 0 END AS safe FROM kashier_orders WHERE mode='live' AND kind='rent' AND status IN('pending','processing','paid','review_required') AND (target_id=? OR target_id IN(SELECT id FROM friendly_game_rent_payments WHERE game_id=?) OR json_extract(CASE WHEN json_valid(details) THEN details ELSE '{}' END,'$.game_id')=?)";
export async function nativeRentQuote(db,session,input){
 if(!input||!uuid(input.gameId)||Object.keys(input).some(k=>k!=='gameId'))fail('INVALID_BOOKING',400);
 const uid=session.account.id,game=await db.prepare('SELECT * FROM friendly_games WHERE id=?').bind(input.gameId).first();
 if(!future(game)||game.host_pays!==0||game.pricing_version!==2)fail('RENT_RECONCILIATION_REQUIRED');
 if(!await db.prepare("SELECT id FROM friendly_game_participants WHERE game_id=? AND member_id=? AND is_waitlisted=0 AND pay_status IN('pending','approved')").bind(game.id,uid).first())fail('NOT_PARTICIPANT',403);
 if(await db.prepare("SELECT id FROM friendly_game_rent_payments WHERE game_id=? AND member_id=? AND pay_status='pending'").bind(game.id,uid).first())fail('PAYMENT_ALREADY_SUBMITTED');
 if((await db.prepare(rentCardSQL).bind(game.id,game.id,game.id).first())?.safe!==1)fail('CARD_PAYMENT_RECONCILIATION_REQUIRED');
 const remaining=(await db.prepare(rentBalanceSQL).bind(game.id).first())?.amount;
 if(!Number.isSafeInteger(remaining)||remaining<0||remaining>1000000000)fail('RENT_RECONCILIATION_REQUIRED');
 return {amountPiastres:remaining};
}
export async function nativePayRent(db,bucket,session,input){
 if(!input||!uuid(input.gameId)||!['instapay','e_wallet'].includes(input.paymentMethod)||!clean(input.receiptKey,500)||!Number.isSafeInteger(input.expectedAmountPiastres)||input.expectedAmountPiastres<=0||Object.keys(input).some(k=>!['gameId','paymentMethod','receiptKey','expectedAmountPiastres'].includes(k)))fail('INVALID_BOOKING',400);
 const uid=session.account.id,game=await db.prepare('SELECT * FROM friendly_games WHERE id=?').bind(input.gameId).first();
 if(!future(game)||game.host_pays!==0||game.pricing_version!==2)fail('RENT_RECONCILIATION_REQUIRED');
 const previous=await db.prepare('SELECT r.id,r.amount,r.pay_method,r.pay_status FROM friendly_game_rent_payments r WHERE game_id=? AND member_id=? AND pay_receipt_url=?').bind(game.id,uid,input.receiptKey).first();
 if(previous){if(piastres(previous.amount)===input.expectedAmountPiastres&&previous.pay_method===input.paymentMethod&&previous.pay_status!=='rejected')return {ok:true,replayed:true,amount:previous.amount};fail('PAYMENT_ALREADY_SUBMITTED');}
 const member=await db.prepare("SELECT id FROM friendly_game_participants WHERE game_id=? AND member_id=? AND is_waitlisted=0 AND pay_status IN('pending','approved')").bind(game.id,uid).first();if(!member)fail('NOT_PARTICIPANT');
 const remaining=(await db.prepare(rentBalanceSQL).bind(game.id).first())?.amount;
 if(!Number.isSafeInteger(remaining)||remaining<=0||remaining!==input.expectedAmountPiastres||remaining>1000000000)fail('PRICE_CHANGED');
 const meta=await receiptMetadata(db,input.receiptKey,uid);await actualReceipt(bucket,input.receiptKey,meta);
 const id=crypto.randomUUID(),time=now();
 try{await db.batch([activeSession(db,session),gameGuard(db,game),
 assert(db,"SELECT count(*) FROM friendly_game_participants WHERE id=? AND game_id=? AND member_id=? AND is_waitlisted=0 AND pay_status IN('pending','approved')",member.id,game.id,uid),
 assert(db,"SELECT CASE WHEN count(*)=0 THEN 1 ELSE 0 END FROM friendly_game_rent_payments WHERE game_id=? AND member_id=? AND pay_status='pending'",game.id,uid),
 assert(db,"SELECT count(*) FROM ("+rentBalanceSQL+") WHERE amount=?",game.id,remaining),
 assert(db,rentCardSQL,game.id,game.id,game.id),
 assert(db,"SELECT count(*) FROM playza_runtime_uploads u JOIN playza_runtime_receipt_hashes h ON h.object_key=u.object_key AND h.owner_id=u.owner_id WHERE u.object_key=? AND u.owner_id=? AND h.sha256=?",input.receiptKey,uid,meta.sha256),
 db.prepare('INSERT INTO playza_runtime_receipt_claims(object_key,participant_id,user_id) VALUES(?,?,?)').bind(input.receiptKey,id,uid),
 db.prepare("INSERT INTO playza_manual_match_payments(participant_id,game_id,user_id,method,receipt_key,receipt_sha256,amount_piastres,status,created_at) VALUES(?,?,?,?,?,?,?,'pending',?)").bind(id,game.id,uid,input.paymentMethod,input.receiptKey,meta.sha256,remaining,time),
 db.prepare("INSERT INTO friendly_game_rent_payments(id,game_id,member_id,amount,pay_method,pay_receipt_url,pay_status,created_at) VALUES(?,?,?,?,?,?,'pending',?)").bind(id,game.id,uid,remaining/100,input.paymentMethod,input.receiptKey,time),
 db.prepare("INSERT INTO playza_runtime_outbox(event_key,event_type,payload,created_at) VALUES(?,'payment_submitted',?,?)").bind('rent-payment:'+id,JSON.stringify({gameId:game.id,userId:uid,paymentId:id,kind:'rent'}),time)]);
 }catch{const replay=await db.prepare("SELECT amount FROM friendly_game_rent_payments WHERE game_id=? AND member_id=? AND pay_receipt_url=? AND pay_method=? AND pay_status IN('pending','approved')").bind(game.id,uid,input.receiptKey,input.paymentMethod).first();if(replay&&piastres(replay.amount)===remaining)return {ok:true,replayed:true,amount:replay.amount};fail('RENT_PAYMENT_CONFLICT');}
 return {ok:true,replayed:false,amount:remaining/100};
}
async function pendingRent(db,bucket,id,verifyFile=true){
 const row=await db.prepare("SELECT r.*,g.title,g.status AS game_status,g.game_date,g.start_time,g.host_pays,p.name AS player_name FROM friendly_game_rent_payments r JOIN friendly_games g ON g.id=r.game_id LEFT JOIN profiles p ON p.id=r.member_id WHERE r.id=?").bind(id).first();
 if(!row||row.pay_status!=='pending'||row.host_pays!==0||!uuid(row.member_id)||!['instapay','e_wallet'].includes(row.pay_method)||!clean(row.pay_receipt_url,500))fail('RENT_RECONCILIATION_REQUIRED');
 const total=piastres(row.amount);if(total<=0||total>1000000000)fail('INVALID_PRICE');
 const meta=await receiptMetadata(db,row.pay_receipt_url,row.member_id);if(verifyFile)await actualReceipt(bucket,row.pay_receipt_url,meta);
 const claim=await db.prepare('SELECT user_id,participant_id FROM playza_runtime_receipt_claims WHERE object_key=?').bind(row.pay_receipt_url).first();
 // Historical rent proof must be reconciled explicitly, never infer owner or amount.
 if(!meta.sha256||!claim||claim.user_id!==row.member_id||claim.participant_id!==row.id)fail('RECEIPT_PROVENANCE_REQUIRED');
 const audit=await db.prepare('SELECT * FROM playza_manual_match_payments WHERE participant_id=?').bind(id).first();
 if(audit&&(audit.status!=='pending'||audit.game_id!==row.game_id||audit.user_id!==row.member_id||audit.method!==row.pay_method||audit.receipt_key!==row.pay_receipt_url||audit.receipt_sha256!==meta.sha256||audit.amount_piastres!==total))fail('PAYMENT_RECONCILIATION_REQUIRED');
 const card=await db.prepare(rentCardSQL).bind(id,row.game_id,row.game_id).first();if(card?.safe!==1)fail('CARD_PAYMENT_RECONCILIATION_REQUIRED');
 return {row,meta,total,audit};
}
export async function nativeRentList(db,bucket,session){
 if(!isPlatformAdmin(session.account))fail('ADMIN_REQUIRED',403);
 const rows=(await db.prepare("SELECT r.id,r.member_id,r.pay_method,r.created_at,g.title,g.game_date,g.start_time,p.name FROM friendly_game_rent_payments r JOIN friendly_games g ON g.id=r.game_id LEFT JOIN profiles p ON p.id=r.member_id WHERE r.pay_status='pending' ORDER BY r.created_at DESC LIMIT 100").all()).results;
 const payments=[];for(const r of rows){try{const p=await pendingRent(db,bucket,r.id,false);payments.push({participantId:r.id,kind:'rent',userId:r.member_id,title:r.title,playerName:r.name,method:r.pay_method,receiptKey:p.row.pay_receipt_url,amountPiastres:p.total,createdAt:r.created_at,gameDate:r.game_date,startTime:r.start_time,reviewable:true});}catch(e){if(!(e instanceof ApiError))throw e;payments.push({participantId:r.id,kind:'rent',userId:r.member_id,title:r.title,playerName:r.name,method:r.pay_method,receiptKey:null,createdAt:r.created_at,gameDate:r.game_date,startTime:r.start_time,reviewable:false,blocker:e.code});}}
 return payments;
}
async function nativeReviewRent(db,bucket,session,input,reference,reason){
 const approve=input.decision==='approved';
 const {row,meta,total,audit}=await pendingRent(db,bucket,input.participantId);
 if(approve&&(!['open','full'].includes(row.game_status)||cairoStart(row.game_date,row.start_time)<=Date.now()))fail('GAME_ALREADY_STARTED_RECONCILE_PAYMENT');
 if(approve&&input.confirmedAmountPiastres!==total)fail('PAYMENT_AMOUNT_MISMATCH');
 const time=now(),commands=[activeSession(db,session,true),
 assert(db,'SELECT count(*) FROM friendly_game_rent_payments WHERE id=? AND game_id=? AND member_id=? AND pay_status=\'pending\' AND pay_method=? AND pay_receipt_url=? AND amount=?',row.id,row.game_id,row.member_id,row.pay_method,row.pay_receipt_url,row.amount),
 assert(db,rentCardSQL,row.id,row.game_id,row.game_id),
 assert(db,'SELECT count(*) FROM playza_runtime_uploads u JOIN playza_runtime_receipt_hashes h ON h.object_key=u.object_key AND h.owner_id=u.owner_id JOIN playza_runtime_receipt_claims c ON c.object_key=u.object_key AND c.user_id=u.owner_id WHERE u.object_key=? AND u.owner_id=? AND h.sha256=? AND c.participant_id=?',row.pay_receipt_url,row.member_id,meta.sha256,row.id)];
 if(approve)commands.push(assert(db,"SELECT count(*) FROM friendly_games WHERE id=? AND status IN('open','full') AND game_date=? AND start_time=? AND host_pays=0",row.game_id,row.game_date,row.start_time));
 if(!audit)commands.push(db.prepare("INSERT INTO playza_manual_match_payments(participant_id,game_id,user_id,method,receipt_key,receipt_sha256,amount_piastres,status,created_at) VALUES(?,?,?,?,?,?,?,'pending',?)").bind(row.id,row.game_id,row.member_id,row.pay_method,row.pay_receipt_url,meta.sha256,total,row.created_at??time));
 commands.push(db.prepare("UPDATE playza_manual_match_payments SET status=?,reviewed_at=?,reviewed_by=?,payment_reference=?,review_reason=? WHERE participant_id=? AND status='pending'").bind(input.decision,time,session.account.id,reference||null,reason||null,row.id),assert(db,'SELECT changes()'),
 db.prepare("UPDATE friendly_game_rent_payments SET pay_status=? WHERE id=? AND pay_status='pending'").bind(input.decision,row.id),assert(db,'SELECT changes()'),
 db.prepare("INSERT INTO notifications(id,recipient_id,type,title,body,link,is_read,created_at) VALUES(?,?,'game_fee_reviewed',?,?, '/dashboard/my-games',0,?)").bind(crypto.randomUUID(),row.member_id,approve?'Court rent payment approved':'Court rent payment rejected',approve?'Your court rent payment was verified.':'The administrator verified no funds were received.',time));
 try{await db.batch(commands);}catch{fail('RENT_REVIEW_CONFLICT');}
 return {ok:true,replayed:false,status:input.decision};
}
