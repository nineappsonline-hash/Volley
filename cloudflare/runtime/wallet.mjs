import {ApiError,uuid,isPlatformAdmin,accountAllowed,boundedBytes} from './security.mjs';
import {cairoStart,piastres,reservationPlan} from './games.mjs';
const fail=(code,status=409)=>{throw new ApiError(status,code);};
const now=()=>new Date().toISOString();
const assert=(db,sql,...args)=>db.prepare('INSERT OR REPLACE INTO playza_runtime_assert(id,ok) VALUES(1,('+sql+'))').bind(...args);
const activeAccount="json_extract(u.record_json,'$.deleted_at') IS NULL AND (json_extract(u.record_json,'$.banned_until') IS NULL OR julianday(json_extract(u.record_json,'$.banned_until'))<=julianday('now')) AND coalesce(json_extract(u.record_json,'$.is_anonymous'),0)=0";
function activeSession(db,session,admin=false){
 return assert(db,`SELECT count(*) FROM playza_runtime_sessions s JOIN _playza_auth_users u ON u.id=s.user_id WHERE s.user_id=? AND s.token_hash=? AND s.revoked_at IS NULL AND ${activeAccount}${admin?" AND lower(json_extract(u.record_json,'$.email'))=? AND json_extract(u.record_json,'$.email_confirmed_at') IS NOT NULL":''}`,
 ...[session.account.id,session.hash,...(admin?[session.account.email.toLowerCase()]:[])]);
}
const balance=async(db,uid)=>Number((await db.prepare('SELECT coalesce(sum(delta_piastres),0) AS n FROM playza_wallet_entries WHERE user_id=?').bind(uid).first()).n);
const upcoming=game=>!!game&&['open','full'].includes(game.status)&&cairoStart(game.game_date,game.start_time)>Date.now();
const internalReceiptReference=ref=>typeof ref==='string'&&ref.toLowerCase().startsWith('internal-receipt-review:');
const string=(value,max=200)=>typeof value==='string'?value.trim().slice(0,max):'';

// Storage migration uses the exact private object key. The old refund archive
// may retain the unprefixed source key, so compare both names and the verified
// digest, not just the current path spelling.
const receiptAlias=(a,b)=>`(${a}=${b} OR ${a}='game-fee-receipts/'||${b} OR 'game-fee-receipts/'||${a}=${b})`;
const evidenceSQL=`SELECT u.object_key,u.owner_id,u.byte_length,u.content_type,h.sha256,c.participant_id,c.user_id,
 (EXISTS(SELECT 1 FROM playza_runtime_receipt_hashes h2 JOIN playza_runtime_receipt_claims c2 ON c2.object_key=h2.object_key WHERE h2.sha256=h.sha256 AND (c2.participant_id<>c.participant_id OR c2.user_id<>c.user_id)) OR EXISTS(SELECT 1 FROM playza_runtime_receipt_claims c2 WHERE c2.participant_id=c.participant_id AND c2.object_key<>c.object_key)) AS duplicate_claim,
 EXISTS(SELECT 1 FROM friendly_game_participants p WHERE coalesce(p.sponsor_participant_id,p.id)<>c.participant_id AND
   (${receiptAlias('p.pay_receipt_url','u.object_key')} OR EXISTS(SELECT 1 FROM playza_runtime_receipt_hashes h2 WHERE h2.sha256=h.sha256 AND ${receiptAlias('p.pay_receipt_url','h2.object_key')}))) AS duplicate_group,
 EXISTS(SELECT 1 FROM game_waitlist_refund_records r WHERE ${receiptAlias('r.receipt_url','u.object_key')} OR EXISTS(SELECT 1 FROM playza_runtime_receipt_hashes h2 WHERE h2.sha256=h.sha256 AND ${receiptAlias('r.receipt_url','h2.object_key')})) AS legacy_refunded,
 EXISTS(SELECT 1 FROM playza_wallet_refunds r WHERE ${receiptAlias('r.source_receipt_reference','u.object_key')} OR EXISTS(SELECT 1 FROM playza_runtime_receipt_hashes h2 WHERE h2.sha256=h.sha256 AND ${receiptAlias('r.source_receipt_reference','h2.object_key')})) AS wallet_refunded
 FROM playza_runtime_uploads u
 JOIN playza_runtime_receipt_hashes h ON h.object_key=u.object_key AND h.owner_id=u.owner_id
 JOIN playza_runtime_receipt_claims c ON c.object_key=u.object_key AND c.user_id=u.owner_id
 WHERE u.object_key=?`;
async function verifiedReceipt(db,root){
 const proof=await db.prepare(evidenceSQL).bind(root.pay_receipt_url).first();
 if(!proof||proof.owner_id!==root.member_id||proof.user_id!==root.member_id||proof.participant_id!==root.id||
   !Number.isSafeInteger(proof.byte_length)||proof.byte_length<=0||!['image/jpeg','image/png','image/webp'].includes(proof.content_type)||!(/^[a-f0-9]{64}$/.test(proof.sha256??'')))fail('RECEIPT_PROVENANCE_REQUIRED');
 if(proof.duplicate_claim||proof.duplicate_group)fail('AMBIGUOUS_RECEIPT');
 if(proof.legacy_refunded||proof.wallet_refunded)fail('REFUND_PREVIOUSLY_RECORDED');
 return proof;
}
function receiptGuard(db,root,proof){
 // Repeat all evidence tests on the primary D1 transaction, including owner,
 // group, digest and previous-refund aliases; metadata cannot race the claim.
 return assert(db,`SELECT count(*) FROM (${evidenceSQL}) e WHERE e.owner_id=? AND e.user_id=? AND e.participant_id=? AND e.byte_length=? AND e.content_type=? AND e.sha256=? AND e.duplicate_claim=0 AND e.duplicate_group=0 AND e.legacy_refunded=0 AND e.wallet_refunded=0`,root.pay_receipt_url,root.member_id,root.member_id,root.id,proof.byte_length,proof.content_type,proof.sha256);
}
async function verifiedGroup(db,participantId,allowPast=false){
 const root=await db.prepare('SELECT * FROM friendly_game_participants WHERE id=?').bind(participantId).first();
 if(!root||!uuid(root.member_id)||root.role!=='player'||root.sponsor_participant_id!==null||root.is_waitlisted!==0||root.pay_status!=='approved')fail('NOT_REFUNDABLE_BOOKING');
 const game=await db.prepare('SELECT id,title,creator_id,host_pays,game_date,start_time,status,max_players,share_price FROM friendly_games WHERE id=?').bind(root.game_id).first();
 if(!(allowPast?!!game&&['open','full','completed'].includes(game.status):upcoming(game))||game.host_pays!==0||root.member_id===game.creator_id)fail('NOT_REFUNDABLE_BOOKING');
 if(await db.prepare('SELECT game_id FROM court_owner_payouts WHERE game_id=?').bind(game.id).first())fail('OWNER_PAYOUT_RECONCILIATION_REQUIRED');
 const payer=await db.prepare('SELECT record_json FROM _playza_auth_users WHERE id=?').bind(root.member_id).first();
 if(!payer||!accountAllowed(JSON.parse(payer.record_json)))fail('NOT_REFUNDABLE_ACCOUNT');
 const guests=(await db.prepare('SELECT * FROM friendly_game_participants WHERE sponsor_participant_id=? ORDER BY id').bind(root.id).all()).results;
 if(guests.length>20)fail('AMBIGUOUS_GUEST_GROUP');
 const rows=[root,...guests];
 const method=root.pay_method,receipt=root.pay_receipt_url;
 if(!['instapay','e_wallet','wallet'].includes(method))fail('UNSUPPORTED_PAYMENT');
 const each=piastres(root.share_amount);
 if(each<=0||rows.some((p,i)=>p.game_id!==game.id||p.role!=='player'||p.is_waitlisted!==0||p.pay_status!=='approved'||p.pay_method!==method||p.pay_receipt_url!==receipt||piastres(p.share_amount)!==each||(i>0&&(p.member_id!==null||p.sponsor_participant_id!==root.id))))fail('AMBIGUOUS_GUEST_GROUP');
 const total=each*rows.length;
 if(!Number.isSafeInteger(total)||total<=0||total>1000000000)fail('INVALID_PRICE');
 const ids=rows.map(row=>row.id),slots=ids.map(()=>'?').join(',');
 const prior=await db.prepare('SELECT participant_id FROM game_waitlist_refund_records WHERE participant_id IN('+slots+') UNION ALL SELECT participant_id FROM playza_wallet_refunds WHERE participant_id IN('+slots+') LIMIT 1').bind(...ids,...ids).first();
 if(prior)fail('REFUND_PREVIOUSLY_RECORDED');
 let provenance=null;
 if(method==='wallet'){
  const debit=await db.prepare("SELECT user_id,game_id,delta_piastres FROM playza_wallet_entries WHERE participant_id=? AND kind='booking_debit'").bind(root.id).first();
  if(!debit||debit.user_id!==root.member_id||debit.game_id!==game.id||debit.delta_piastres!==-total||receipt!==null)fail('WALLET_PAYMENT_UNVERIFIED');
 }else{
  if(typeof receipt!=='string'||!receipt.trim())fail('RECEIPT_REQUIRED');
  // A legacy approval alone is not evidence. Require the exact reconciled
  // private receipt, verified digest and immutable payer-group claim.
  provenance=await verifiedReceipt(db,root);
 }
 const verified=await db.prepare('SELECT * FROM playza_manual_match_payments WHERE participant_id=?').bind(root.id).first();
 if(verified&&(verified.status!=='approved'||verified.method!==method||verified.receipt_key!==receipt||verified.amount_piastres!==total||verified.user_id!==root.member_id||verified.game_id!==game.id||!verified.payment_reference||!provenance||verified.receipt_sha256!==provenance.sha256))fail('PAYMENT_RECONCILIATION_REQUIRED');
 return {root,game,rows,total,method,provenance,verifiedReference:verified?.payment_reference??null};
}
function publicCandidate(group,requestedAt=null,admin=false){
 const {root,game,rows,total,method}=group;
 const cutoff=cairoStart(game.game_date,game.start_time)-30*60*1000;
 return {participantId:root.id,gameId:game.id,title:game.title,gameDate:game.game_date,startTime:game.start_time,totalPiastres:total,players:rows.length,method,requestedAt,cutoffAt:new Date(cutoff).toISOString(),canRequest:Date.now()<=cutoff||!!requestedAt&&Date.parse(requestedAt)<=cutoff,
 ...(admin?{payerName:root.player_name??'Player',payerId:root.member_id,receiptReference:method==='wallet'?null:root.pay_receipt_url,verifiedPaymentReference:internalReceiptReference(group.verifiedReference)?null:group.verifiedReference??null}:{})};
}
export async function walletAccount(db,session){
 const uid=session.account.id;
 const ledger=await db.prepare('SELECT event_key,game_id,kind,delta_piastres,created_at FROM playza_wallet_entries WHERE user_id=? ORDER BY created_at DESC,event_key DESC LIMIT 100').bind(uid).all();
 const refunds=await db.prepare('SELECT participant_id,game_id,total_piastres,wallet_piastres,external_piastres,resolution,created_at FROM playza_wallet_refunds WHERE user_id=? ORDER BY created_at DESC LIMIT 100').bind(uid).all();
 const bookings=await db.prepare("SELECT p.id FROM friendly_game_participants p JOIN friendly_games g ON g.id=p.game_id WHERE p.member_id=? AND p.role='player' AND p.pay_status='approved' AND p.is_waitlisted=0 AND g.status IN ('open','full') AND g.game_date>=date('now','-1 day') ORDER BY g.game_date,g.start_time LIMIT 100").bind(uid).all();
 const eligible=[];
 for(const p of bookings.results){try{const group=await verifiedGroup(db,p.id);const req=await db.prepare('SELECT requested_at,resolution,status FROM playza_wallet_cancellation_requests WHERE participant_id=?').bind(p.id).first();eligible.push({...publicCandidate(group,req?.requested_at),requestResolution:req?.resolution??null,requestStatus:req?.status??null});}catch(error){if(!(error instanceof ApiError))throw error;}}
 const publicGames=await db.prepare("SELECT id,title,share_price,game_date,start_time,area,location,max_players FROM friendly_games g WHERE is_public=1 AND status='open' AND host_pays=0 AND creation_payment_approved=1 AND game_date>=date('now','-1 day') AND NOT EXISTS(SELECT 1 FROM friendly_game_participants p WHERE p.game_id=g.id AND p.member_id=?) ORDER BY game_date,start_time,id LIMIT 100").bind(uid).all();
 const games=publicGames.results.filter(g=>{try{return cairoStart(g.game_date,g.start_time)>Date.now()&&piastres(g.share_price)>0;}catch{return false;}}).map(g=>({id:g.id,title:g.title,gameDate:g.game_date,startTime:g.start_time,area:g.area,location:g.location,pricePiastres:piastres(g.share_price)}));
 return {balancePiastres:await balance(db,uid),ledger:ledger.results,refunds:refunds.results,bookings:eligible,games};
}
export async function bookWithWallet(db,session,input){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['gameId','requestId','guests','inviteCode','expectedAmountPiastres'].includes(k))||!Number.isSafeInteger(input.expectedAmountPiastres)||input.expectedAmountPiastres<=0)fail('INVALID_BOOKING',400);
 const {expectedAmountPiastres,...bookingInput}=input;
 const plan=await reservationPlan(db,session.account,bookingInput,false,true);
 if(plan.previous){const debit=await db.prepare("SELECT delta_piastres FROM playza_wallet_entries WHERE participant_id=? AND user_id=? AND kind='booking_debit'").bind(plan.previous.participant_id,session.account.id).first();if(debit?.delta_piastres!==-expectedAmountPiastres)fail('PRICE_CHANGED');if(!await db.prepare('SELECT id FROM friendly_game_participants WHERE id=? AND member_id=?').bind(plan.previous.participant_id,session.account.id).first())fail('BOOKING_ALREADY_CANCELLED');return {participantId:plan.previous.participant_id,replayed:true,balancePiastres:await balance(db,session.account.id)};}
 if(plan.amountPiastres!==expectedAmountPiastres)fail('PRICE_CHANGED');
 if(!Number.isSafeInteger(plan.amountPiastres)||plan.amountPiastres<=0||plan.amountPiastres>1000000000)fail('INVALID_PRICE');
 const debit=db.prepare("INSERT INTO playza_wallet_entries(event_key,user_id,participant_id,game_id,kind,delta_piastres,created_at) VALUES(?,?,?,?,'booking_debit',?,?)")
 .bind('booking:'+plan.id,session.account.id,plan.id,plan.game.id,-plan.amountPiastres,plan.now);
 try{await db.batch([activeSession(db,session),...plan.commands,debit]);}
 catch(error){
  const previous=await db.prepare('SELECT * FROM playza_runtime_booking_requests WHERE user_id=? AND request_id=?').bind(session.account.id,plan.requestId).first();
  if(previous?.input_hash===plan.inputHash){const debit=await db.prepare("SELECT delta_piastres FROM playza_wallet_entries WHERE participant_id=? AND user_id=? AND kind='booking_debit'").bind(previous.participant_id,session.account.id).first();if(debit?.delta_piastres!==-expectedAmountPiastres)fail('PRICE_CHANGED');if(!await db.prepare('SELECT id FROM friendly_game_participants WHERE id=? AND member_id=?').bind(previous.participant_id,session.account.id).first())fail('BOOKING_ALREADY_CANCELLED');return {participantId:previous.participant_id,replayed:true,balancePiastres:await balance(db,session.account.id)};}
  if(/INSUFFICIENT_WALLET/.test(String(error)))fail('INSUFFICIENT_WALLET');
  if(/GAME_FULL/.test(String(error)))fail('GAME_FULL');
  fail('BOOKING_CONFLICT');
 }
 return {participantId:plan.id,replayed:false,balancePiastres:await balance(db,session.account.id)};
}
export async function requestCancellation(db,session,input){
 if(!input||!uuid(input.participantId)||Object.keys(input).some(k=>!['participantId','resolution','destinationKind','destinationNumber'].includes(k)))fail('INVALID_BOOKING',400);
 const explicit=input.resolution!==undefined;
 const choice=explicit?requestedChoice(input):null;
 if(!explicit&&Object.keys(input).length!==1)fail('INVALID_REFUND_REQUEST',400);
 const root=await db.prepare('SELECT * FROM friendly_game_participants WHERE id=? AND member_id=?').bind(input.participantId,session.account.id).first();
 if(!root)fail('NOT_FOUND',404);
 const existing=await db.prepare('SELECT * FROM playza_wallet_cancellation_requests WHERE participant_id=?').bind(root.id).first();
 if(existing?.resolution){
  if(explicit&&existing.resolution===choice.resolution&&existing.destination_kind===choice.destinationKind&&existing.destination_number===choice.destinationNumber)return {ok:true,replayed:true,status:existing.status};
  fail('REFUND_REQUEST_EXISTS');
 }
 const group=await verifiedGroup(db,root.id),cutoff=cairoStart(group.game.game_date,group.game.start_time)-30*60*1000;
 const requestedAt=existing?.requested_at??now();
 if(Date.parse(requestedAt)>cutoff||(!existing&&Date.now()>cutoff))fail('CONTACT_ADMIN');
 if(explicit&&group.method==='wallet'&&choice.resolution==='external')fail('WALLET_REFUND_ONLY');
 const commands=[activeSession(db,session),assert(db,"SELECT count(*) FROM friendly_games WHERE id=? AND game_date IS ? AND start_time IS ? AND status IN ('open','full')",group.game.id,group.game.game_date,group.game.start_time),assert(db,"SELECT count(*) FROM friendly_game_participants WHERE id=? AND member_id=? AND pay_status='approved' AND NOT EXISTS(SELECT 1 FROM playza_wallet_refunds r WHERE r.participant_id=friendly_game_participants.id) AND NOT EXISTS(SELECT 1 FROM playza_wallet_external_claims c WHERE c.participant_id=friendly_game_participants.id)",root.id,session.account.id)];
 if(!explicit)commands.push(db.prepare("INSERT OR IGNORE INTO playza_wallet_cancellation_requests(participant_id,user_id,game_id,requested_at) VALUES(?,?,?,?)").bind(root.id,session.account.id,group.game.id,requestedAt));
 else{
  const values=[choice.resolution,choice.destinationKind,choice.destinationNumber,group.total,group.method,group.game.title,group.game.game_date,group.game.start_time,new Date(cutoff).toISOString(),root.player_name??'Player'];
  if(existing)commands.push(db.prepare("UPDATE playza_wallet_cancellation_requests SET resolution=?,destination_kind=?,destination_number=?,total_piastres=?,original_method=?,game_title=?,game_date=?,start_time=?,cutoff_at=?,payer_name=? WHERE participant_id=? AND user_id=? AND status='pending' AND resolution IS NULL").bind(...values,root.id,session.account.id),assert(db,'SELECT changes()'));
  else commands.push(db.prepare("INSERT INTO playza_wallet_cancellation_requests(participant_id,user_id,game_id,requested_at,resolution,destination_kind,destination_number,total_piastres,original_method,game_title,game_date,start_time,cutoff_at,payer_name) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(root.id,session.account.id,group.game.id,requestedAt,...values));
 }
 try{await db.batch(commands);}catch{const again=await db.prepare('SELECT * FROM playza_wallet_cancellation_requests WHERE participant_id=? AND user_id=?').bind(root.id,session.account.id).first();if(explicit&&again?.resolution===choice.resolution&&again.destination_kind===choice.destinationKind&&again.destination_number===choice.destinationNumber)return {ok:true,replayed:true,status:again.status};fail('CANCELLATION_REQUEST_FAILED');}
 return {ok:true,status:'pending'};
}
export async function adminRefundCandidates(db,session){
 if(!isPlatformAdmin(session.account))fail('ADMIN_REQUIRED',403);
 const list=await db.prepare("SELECT p.id,p.game_id,p.player_name,g.title,c.requested_at FROM friendly_game_participants p JOIN friendly_games g ON g.id=p.game_id LEFT JOIN playza_wallet_cancellation_requests c ON c.participant_id=p.id WHERE p.member_id IS NOT NULL AND p.role='player' AND p.is_waitlisted=0 AND p.pay_status='approved' AND p.pay_method IN ('wallet','instapay','e_wallet') AND p.share_amount>0 AND (c.resolution IS NULL) AND g.status IN ('open','full') AND g.game_date>=date('now','-1 day') ORDER BY c.requested_at IS NULL,c.requested_at,g.game_date,g.start_time LIMIT 100").all();
 const candidates=[],blocked=[];
 for(const row of list.results){try{const candidate=publicCandidate(await verifiedGroup(db,row.id),row.requested_at,true);const claim=await db.prepare('SELECT admin_id,total_piastres,original_payment_reference,reason,claimed_at FROM playza_wallet_external_claims WHERE participant_id=?').bind(row.id).first();candidates.push({...candidate,externalClaim:claim?{ownedByMe:claim.admin_id===session.account.id,claimedAt:claim.claimed_at,...(claim.admin_id===session.account.id?{totalPiastres:claim.total_piastres,originalPaymentReference:claim.original_payment_reference,reason:claim.reason}:{})}:null});}catch(error){if(!(error instanceof ApiError))throw error;blocked.push({participantId:row.id,gameId:row.game_id,payerName:row.player_name,title:row.title,requestedAt:row.requested_at,blocker:error.code});}}
 const audit=await db.prepare('SELECT participant_id,game_id,user_id,admin_id,total_piastres,wallet_piastres,external_piastres,original_method,original_payment_reference,source_receipt_reference,participant_snapshot,transfer_reference,resolution,reason,created_at FROM playza_wallet_refunds ORDER BY created_at DESC LIMIT 100').all();
 const pendingClaims=await db.prepare('SELECT c.participant_id,c.game_id,c.admin_id,c.total_piastres,c.claimed_at FROM playza_wallet_external_claims c WHERE NOT EXISTS(SELECT 1 FROM playza_wallet_refunds r WHERE r.participant_id=c.participant_id) AND NOT EXISTS(SELECT 1 FROM playza_wallet_cancellation_requests q WHERE q.participant_id=c.participant_id AND q.resolution IS NOT NULL) ORDER BY c.claimed_at LIMIT 100').all();
 return {candidates,blocked,refunds:audit.results,pendingClaims:pendingClaims.results.map(c=>({participantId:c.participant_id,gameId:c.game_id,totalPiastres:c.total_piastres,claimedAt:c.claimed_at,ownedByMe:c.admin_id===session.account.id}))};
}
function groupGuards(db,session,group,allowPast=false){
 const {root,game,rows,total,method,provenance,verifiedReference}=group;
 return [activeSession(db,session,true),
  assert(db,`SELECT count(*) FROM friendly_games WHERE id=? AND creator_id IS ? AND status IN (${allowPast?"'open','full','completed'":"'open','full'"}) AND host_pays=0 AND game_date IS ? AND start_time IS ?`,game.id,game.creator_id,game.game_date,game.start_time),
  assert(db,'SELECT CASE WHEN count(*)=0 THEN 1 ELSE 0 END FROM court_owner_payouts WHERE game_id=?',game.id),
  assert(db,"SELECT CASE WHEN count(*)=? THEN 1 ELSE 0 END FROM friendly_game_participants WHERE sponsor_participant_id=?",rows.length-1,root.id),
  ...rows.map(p=>assert(db,"SELECT count(*) FROM friendly_game_participants WHERE id=? AND game_id IS ? AND member_id IS ? AND sponsor_participant_id IS ? AND role='player' AND pay_status='approved' AND is_waitlisted=0 AND pay_method IS ? AND pay_receipt_url IS ? AND share_amount IS ? AND NOT EXISTS(SELECT 1 FROM game_waitlist_refund_records WHERE participant_id=friendly_game_participants.id) AND NOT EXISTS(SELECT 1 FROM playza_wallet_refunds WHERE participant_id=friendly_game_participants.id)",p.id,p.game_id,p.member_id,p.sponsor_participant_id,p.pay_method,p.pay_receipt_url,p.share_amount)),
  assert(db,`SELECT count(*) FROM _playza_auth_users u WHERE id=? AND ${activeAccount}`,root.member_id),
  ...(method==='wallet'?[assert(db,"SELECT count(*) FROM playza_wallet_entries WHERE user_id=? AND game_id=? AND participant_id=? AND kind='booking_debit' AND delta_piastres=?",root.member_id,game.id,root.id,-total)]:[receiptGuard(db,root,provenance),...(verifiedReference?[assert(db,"SELECT count(*) FROM playza_manual_match_payments WHERE participant_id=? AND status='approved' AND user_id=? AND game_id=? AND method=? AND receipt_key=? AND receipt_sha256=? AND amount_piastres=? AND payment_reference=?",root.id,root.member_id,game.id,method,root.pay_receipt_url,provenance.sha256,total,verifiedReference)]:[assert(db,"SELECT CASE WHEN count(*)=0 THEN 1 ELSE 0 END FROM playza_manual_match_payments WHERE participant_id=?",root.id)])]),
 ];
}
function sameClaim(claim,session,input,originalRef,reason){
 return claim.admin_id===session.account.id&&claim.total_piastres===input.confirmedAmountPiastres&&claim.original_payment_reference===originalRef&&claim.reason===reason;
}
export async function claimExternalRefund(db,session,input){
 if(!isPlatformAdmin(session.account))fail('ADMIN_REQUIRED',403);
 if(!input||!uuid(input.participantId)||input.confirmedPayment!==true||!Number.isSafeInteger(input.confirmedAmountPiastres)||input.confirmedAmountPiastres<=0||Object.keys(input).some(k=>!['participantId','confirmedPayment','confirmedAmountPiastres','originalPaymentReference','reason'].includes(k)))fail('INVALID_REFUND',400);
 const originalRef=string(input.originalPaymentReference),reason=string(input.reason,500);
 if(!originalRef||!reason||internalReceiptReference(originalRef))fail('PAYMENT_REFERENCE_REQUIRED',400);
 if(await db.prepare('SELECT participant_id FROM playza_wallet_refunds WHERE participant_id=?').bind(input.participantId).first())fail('ALREADY_REFUNDED');
 if(await explicitRequest(db,input.participantId))fail('REFUND_REQUEST_USE_ADMIN_QUEUE');
 const group=await verifiedGroup(db,input.participantId),{root,game,total,method}=group;
 const existing=await db.prepare('SELECT * FROM playza_wallet_external_claims WHERE participant_id=?').bind(input.participantId).first();
 if(existing){if(sameClaim(existing,session,input,originalRef,reason))return {ok:true,replayed:true};fail('EXTERNAL_REFUND_LOCKED');}
 if(method==='wallet')fail('WALLET_REFUND_ONLY');
 if(total!==input.confirmedAmountPiastres)fail('REFUND_AMOUNT_MISMATCH');
 if(group.verifiedReference&&!internalReceiptReference(group.verifiedReference)&&originalRef!==group.verifiedReference)fail('PAYMENT_REFERENCE_MISMATCH');
 try{await db.batch([...groupGuards(db,session,group),noExplicitRequestGuard(db,root.id),
 assert(db,"SELECT CASE WHEN count(*)=0 THEN 1 ELSE 0 END FROM playza_manual_match_payments WHERE lower(payment_reference)=lower(?) AND participant_id<>?",originalRef,root.id),
 db.prepare('INSERT INTO playza_wallet_external_claims(participant_id,game_id,user_id,admin_id,total_piastres,original_payment_reference,source_receipt_reference,reason,claimed_at) VALUES(?,?,?,?,?,?,?,?,?)').bind(root.id,game.id,root.member_id,session.account.id,total,originalRef,root.pay_receipt_url,reason,now())]);}
 catch{const replay=await db.prepare('SELECT * FROM playza_wallet_external_claims WHERE participant_id=?').bind(root.id).first();if(replay&&sameClaim(replay,session,input,originalRef,reason))return {ok:true,replayed:true};fail('EXTERNAL_REFUND_LOCKED');}
 return {ok:true,replayed:false};
}
function sameRefund(row,input,originalRef,transferRef){
 return row.resolution===input.resolution&&row.total_piastres===input.confirmedAmountPiastres&&row.original_payment_reference===(originalRef||null)&&row.transfer_reference===(transferRef||null);
}
export async function resolveRefund(db,session,input,requestRow=null){
 if(!isPlatformAdmin(session.account))fail('ADMIN_REQUIRED',403);
 if(!input||!uuid(input.participantId)||!['wallet','external'].includes(input.resolution)||input.confirmedPayment!==true||!Number.isSafeInteger(input.confirmedAmountPiastres)||input.confirmedAmountPiastres<=0||Object.keys(input).some(k=>!['participantId','resolution','confirmedPayment','confirmedAmountPiastres','originalPaymentReference','transferReference','transferCompleted','reason'].includes(k)))fail('INVALID_REFUND',400);
 const originalRef=string(input.originalPaymentReference),transferRef=string(input.transferReference),reason=string(input.reason,500);
 if(!reason)fail('REFUND_REASON_REQUIRED',400);
 if(internalReceiptReference(originalRef)||internalReceiptReference(transferRef))fail('PAYMENT_REFERENCE_REQUIRED',400);
 if(input.resolution==='external'&&(input.transferCompleted!==true||!transferRef))fail('TRANSFER_CONFIRMATION_REQUIRED',400);
 if(input.resolution==='wallet'&&(transferRef||input.transferCompleted===true))fail('INVALID_REFUND',400);
 const previous=await db.prepare('SELECT * FROM playza_wallet_refunds WHERE participant_id=?').bind(input.participantId).first();
 if(previous){if((previous.resolution!=='external'||previous.admin_id===session.account.id)&&sameRefund(previous,input,originalRef,transferRef))return {ok:true,replayed:true};fail('ALREADY_REFUNDED');}
 const selected=await explicitRequest(db,input.participantId);
 if(selected&&!requestRow)fail('REFUND_REQUEST_USE_ADMIN_QUEUE');
 const group=await verifiedGroup(db,input.participantId,!!requestRow),{root,game,rows,total,method}=group;
 if(input.confirmedAmountPiastres!==total)fail('REFUND_AMOUNT_MISMATCH');
 if(group.verifiedReference&&!internalReceiptReference(group.verifiedReference)&&originalRef!==group.verifiedReference)fail('PAYMENT_REFERENCE_MISMATCH');
 if(method==='wallet'&&(input.resolution!=='wallet'||originalRef))fail('WALLET_REFUND_ONLY');
 if(method!=='wallet'&&!originalRef)fail('PAYMENT_REFERENCE_REQUIRED',400);
 const externalClaim=await db.prepare('SELECT * FROM playza_wallet_external_claims WHERE participant_id=?').bind(root.id).first();
 if(input.resolution==='external'&&(!externalClaim||!sameClaim(externalClaim,session,input,originalRef,reason)))fail('EXTERNAL_REFUND_CLAIM_REQUIRED');
 if(input.resolution==='wallet'&&externalClaim)fail('EXTERNAL_REFUND_LOCKED');
 const wallet=input.resolution==='wallet'?total:0,external=total-wallet,created=now();
 const commands=[...groupGuards(db,session,group,!!requestRow),
  ...(requestRow?[requestGuard(db,requestRow,'pending')]:[noExplicitRequestGuard(db,root.id)]),
  assert(db,"SELECT CASE WHEN count(*)=0 THEN 1 ELSE 0 END FROM playza_manual_match_payments WHERE lower(payment_reference)=lower(?) AND participant_id<>?",originalRef,root.id),
  db.prepare('INSERT INTO playza_wallet_refunds(participant_id,game_id,user_id,admin_id,total_piastres,wallet_piastres,external_piastres,original_method,original_payment_reference,source_receipt_reference,participant_snapshot,transfer_reference,resolution,reason,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
   .bind(root.id,game.id,root.member_id,session.account.id,total,wallet,external,method,originalRef||null,root.pay_receipt_url||null,JSON.stringify(rows.map(p=>({id:p.id,sharePiastres:piastres(p.share_amount),memberId:p.member_id,sponsorId:p.sponsor_participant_id}))),transferRef||null,input.resolution,reason,created),
 ];
 if(requestRow)commands.push(db.prepare("UPDATE playza_wallet_cancellation_requests SET status='completed',reviewed_at=?,reviewed_by=?,completed_at=?,review_reason=? WHERE participant_id=? AND status='pending'").bind(created,session.account.id,created,reason,root.id),assert(db,'SELECT changes()'));
 if(wallet)commands.push(db.prepare("INSERT INTO playza_wallet_entries(event_key,user_id,participant_id,game_id,kind,delta_piastres,created_at) VALUES(?,?,?,?,'refund_credit',?,?)").bind('refund:'+root.id,root.member_id,root.id,game.id,wallet,created));
 commands.push(
  db.prepare('DELETE FROM friendly_game_participants WHERE sponsor_participant_id=?').bind(root.id),
  assert(db,"SELECT CASE WHEN changes()=? THEN 1 ELSE 0 END",rows.length-1),
  db.prepare('DELETE FROM friendly_game_participants WHERE id=?').bind(root.id),
  assert(db,'SELECT changes()'),
  // Preserve the native preview's disabled waitlist promotion policy.
  db.prepare("UPDATE friendly_games SET status=CASE WHEN (SELECT count(*) FROM friendly_game_participants p WHERE p.game_id=friendly_games.id AND p.is_waitlisted=0)>=max_players THEN 'full' ELSE 'open' END WHERE id=? AND status IN('open','full')").bind(game.id),
  db.prepare("INSERT INTO notifications(id,recipient_id,type,title,body,link,is_read,created_at) VALUES(?,?,'game_fee_reviewed','Booking cancelled',?,'/dashboard/wallet',0,?)").bind(crypto.randomUUID(),root.member_id,wallet?'Your refund was added to your Playza wallet.':'Your administrator recorded your completed external refund.',created),
  db.prepare("INSERT INTO playza_runtime_outbox(event_key,event_type,payload,created_at) VALUES(?,'booking_refunded',?,?)").bind('refund:'+root.id,JSON.stringify({participantId:root.id,gameId:game.id,userId:root.member_id,totalPiastres:total,resolution:input.resolution}),created)
 );
 try{await db.batch(commands);}
 catch(error){const replay=await db.prepare('SELECT * FROM playza_wallet_refunds WHERE participant_id=?').bind(root.id).first();
  if(replay&&(replay.resolution!=='external'||replay.admin_id===session.account.id)&&sameRefund(replay,input,originalRef,transferRef))return {ok:true,replayed:true};
  if(replay)fail('ALREADY_REFUNDED');
  fail('REFUND_CONFLICT');
 }
 return {ok:true,replayed:false,totalPiastres:total,walletPiastres:wallet,externalPiastres:external};
}

const requestedChoice=input=>{
 if(!['wallet','external'].includes(input.resolution))fail('INVALID_REFUND_REQUEST',400);
 if(input.resolution==='wallet'){
  if(input.destinationKind!==undefined||input.destinationNumber!==undefined)fail('INVALID_REFUND_REQUEST',400);
  return {resolution:'wallet',destinationKind:null,destinationNumber:null};
 }
 if(!['instapay','e_wallet'].includes(input.destinationKind)||typeof input.destinationNumber!=='string'||!/^01[0125][0-9]{8}$/.test(input.destinationNumber.trim()))fail('INVALID_REFUND_DESTINATION',400);
 return {resolution:'external',destinationKind:input.destinationKind,destinationNumber:input.destinationNumber.trim()};
};
const explicitRequest=async(db,id)=>db.prepare('SELECT * FROM playza_wallet_cancellation_requests WHERE participant_id=? AND resolution IS NOT NULL').bind(id).first();
const noExplicitRequestGuard=(db,id)=>assert(db,"SELECT CASE WHEN count(*)=0 THEN 1 ELSE 0 END FROM playza_wallet_cancellation_requests WHERE participant_id=? AND resolution IS NOT NULL",id);
const requestGuard=(db,q,status)=>assert(db,"SELECT count(*) FROM playza_wallet_cancellation_requests WHERE participant_id=? AND user_id=? AND game_id=? AND resolution=? AND destination_kind IS ? AND destination_number IS ? AND total_piastres=? AND original_method=? AND requested_at=? AND cutoff_at=? AND status=? AND reviewed_by IS ?",q.participant_id,q.user_id,q.game_id,q.resolution,q.destination_kind,q.destination_number,q.total_piastres,q.original_method,q.requested_at,q.cutoff_at,status,q.reviewed_by);
const groupSnapshot=group=>JSON.stringify(group.rows.map(p=>({id:p.id,sharePiastres:piastres(p.share_amount),memberId:p.member_id,sponsorId:p.sponsor_participant_id})));
const removePaidSeats=(db,group)=>{
 const {root,game,rows}=group;
 return [
 db.prepare('DELETE FROM friendly_game_participants WHERE sponsor_participant_id=?').bind(root.id),
 assert(db,"SELECT CASE WHEN changes()=? THEN 1 ELSE 0 END",rows.length-1),
 db.prepare('DELETE FROM friendly_game_participants WHERE id=?').bind(root.id),
 assert(db,'SELECT changes()'),
 db.prepare("UPDATE friendly_games SET status=CASE WHEN (SELECT count(*) FROM friendly_game_participants p WHERE p.game_id=friendly_games.id AND p.is_waitlisted=0)>=max_players THEN 'full' ELSE 'open' END WHERE id=? AND status IN('open','full')").bind(game.id)
 ];
};
function requestView(q,adminId=null){
 // No storage keys, original payment details, or destination number are
 // included in public game payloads. This projection is owner/admin only.
 const state=q.refunded_at?'completed':q.status;
 return {participantId:q.participant_id,gameId:q.game_id,title:q.game_title??q.current_title??'Match',gameDate:q.game_date??q.current_date??null,startTime:q.start_time??q.current_start??null,requestedAt:q.requested_at,cutoffAt:q.cutoff_at,status:state,
 resolution:q.resolution??q.legacy_resolution??null,destinationKind:q.destination_kind,destinationNumber:q.destination_number,totalPiastres:q.total_piastres??q.refunded_total??null,method:q.original_method,reviewedAt:q.reviewed_at,completedAt:q.completed_at??q.refunded_at??null,rejectionReason:state==='rejected'?q.review_reason:null,
 hasProof:state==='completed'&&!!q.proof_key,
 ...(adminId?{payerName:q.payer_name??q.current_name??'Player',legacy:q.resolution===null,ownedByMe:q.reviewed_by===adminId,proofUploaded:!!q.proof_key}: {})};
}
const requestListSQL="SELECT q.*,g.title current_title,g.game_date current_date,g.start_time current_start,p.player_name current_name,r.created_at refunded_at,r.total_piastres refunded_total,r.resolution legacy_resolution FROM playza_wallet_cancellation_requests q LEFT JOIN friendly_game_participants p ON p.id=q.participant_id LEFT JOIN friendly_games g ON g.id=q.game_id LEFT JOIN playza_wallet_refunds r ON r.participant_id=q.participant_id";
export async function playerRefundRequests(db,session){
 const {results}=await db.prepare(requestListSQL+" WHERE q.user_id=? ORDER BY q.requested_at DESC LIMIT 100").bind(session.account.id).all();
 return {requests:results.map(q=>requestView(q))};
}
export async function adminRefundRequests(db,session){
 if(!isPlatformAdmin(session.account))fail('ADMIN_REQUIRED',403);
 const {results}=await db.prepare(requestListSQL+" ORDER BY CASE WHEN r.participant_id IS NOT NULL THEN 2 WHEN q.status='pending' THEN 0 WHEN q.status='approved' THEN 1 ELSE 2 END,q.requested_at DESC LIMIT 500").all();
 const requests=[];
 for(const q of results){
  const view=requestView(q,session.account.id);
  if(q.resolution&&view.status==='pending'){
   try{
    const group=await verifiedGroup(db,q.participant_id,true);
    view.verifiedPaymentReference=internalReceiptReference(group.verifiedReference)?null:group.verifiedReference;
    if(group.total!==q.total_piastres||group.method!==q.original_method)view.blocker='REFUND_AMOUNT_MISMATCH';
   }catch(error){if(!(error instanceof ApiError))throw error;view.blocker=error.code;}
  }
  requests.push(view);
 }
 return {requests};
}
export async function manageRefundRequest(db,session,input){
 if(!isPlatformAdmin(session.account))fail('ADMIN_REQUIRED',403);
 if(!input||!uuid(input.participantId)||!['approve','reject','finish'].includes(input.action))fail('INVALID_REFUND_REQUEST',400);
 const req=await explicitRequest(db,input.participantId);if(!req)fail('NOT_FOUND',404);
 if(input.action==='reject'){
  if(Object.keys(input).some(k=>!['participantId','action','reason'].includes(k)))fail('INVALID_REFUND_REQUEST',400);
  const reason=string(input.reason,500);if(!reason)fail('REFUND_REASON_REQUIRED',400);
  if(req.status!=='pending')fail('REFUND_ALREADY_REVIEWED');
  const reviewed=now();
  try{await db.batch([activeSession(db,session,true),requestGuard(db,req,'pending'),
    db.prepare("UPDATE playza_wallet_cancellation_requests SET status='rejected',reviewed_by=?,reviewed_at=?,review_reason=? WHERE participant_id=? AND status='pending'").bind(session.account.id,reviewed,reason,req.participant_id),assert(db,'SELECT changes()'),
    db.prepare("INSERT INTO notifications(id,recipient_id,type,title,body,link,is_read,created_at) VALUES(?,?,'game_fee_reviewed','Refund request declined',?,'/dashboard/wallet',0,?)").bind(crypto.randomUUID(),req.user_id,'Your refund request was declined. See your wallet for details.',reviewed)]);
  }catch{fail('REFUND_CONFLICT');}
  return {ok:true,status:'rejected'};
 }
 if(input.action==='approve'){
  if(Object.keys(input).some(k=>!['participantId','action','confirmedPayment','confirmedAmountPiastres','originalPaymentReference'].includes(k))||input.confirmedPayment!==true||!Number.isSafeInteger(input.confirmedAmountPiastres)||input.confirmedAmountPiastres!==req.total_piastres)fail('INVALID_REFUND',400);
  if(req.status!=='pending')fail('REFUND_ALREADY_REVIEWED');
  if(!req.cutoff_at||Date.parse(req.requested_at)>Date.parse(req.cutoff_at))fail('REFUND_CUTOFF_EXPIRED');
  const group=await verifiedGroup(db,req.participant_id,true),{root,game,total,method}=group;
  if(group.total!==req.total_piastres||method!==req.original_method||root.member_id!==req.user_id||game.id!==req.game_id)fail('REFUND_AMOUNT_MISMATCH');
  const originalRef=string(input.originalPaymentReference),reason='Customer-requested refund';
  if(internalReceiptReference(originalRef)||method!=='wallet'&&!originalRef)fail('PAYMENT_REFERENCE_REQUIRED',400);
  if(method==='wallet'&&originalRef)fail('INVALID_REFUND',400);
  if(group.verifiedReference&&!internalReceiptReference(group.verifiedReference)&&originalRef!==group.verifiedReference)fail('PAYMENT_REFERENCE_MISMATCH');
  if(req.resolution==='wallet'){
   await resolveRefund(db,session,{participantId:req.participant_id,resolution:'wallet',confirmedPayment:true,confirmedAmountPiastres:total,originalPaymentReference:originalRef||undefined,reason},req);
   return {ok:true,status:'completed'};
  }
  if(method==='wallet')fail('WALLET_REFUND_ONLY');
  const created=now();
  try{await db.batch([...groupGuards(db,session,group,true),requestGuard(db,req,'pending'),
    assert(db,"SELECT CASE WHEN count(*)=0 THEN 1 ELSE 0 END FROM playza_manual_match_payments WHERE lower(payment_reference)=lower(?) AND participant_id<>?",originalRef,root.id),
    db.prepare("INSERT INTO playza_wallet_external_claims(participant_id,game_id,user_id,admin_id,total_piastres,original_payment_reference,source_receipt_reference,reason,claimed_at) VALUES(?,?,?,?,?,?,?,?,?)").bind(root.id,game.id,root.member_id,session.account.id,total,originalRef,root.pay_receipt_url,reason,created),
    db.prepare("UPDATE playza_wallet_cancellation_requests SET status='approved',reviewed_by=?,reviewed_at=?,review_reason=?,approved_snapshot=? WHERE participant_id=? AND status='pending'").bind(session.account.id,created,reason,groupSnapshot(group),root.id),assert(db,'SELECT changes()'),
    ...removePaidSeats(db,group),
    db.prepare("INSERT INTO notifications(id,recipient_id,type,title,body,link,is_read,created_at) VALUES(?,?,'game_fee_reviewed','Refund approved',?,'/dashboard/wallet',0,?)").bind(crypto.randomUUID(),root.member_id,'Your booking was cancelled. Your refund is awaiting manual transfer.',created)
  ]);}catch{fail('REFUND_CONFLICT');}
  return {ok:true,status:'approved'};
 }
 if(Object.keys(input).some(k=>!['participantId','action','transferReference','transferCompleted'].includes(k))||input.transferCompleted!==true)fail('TRANSFER_CONFIRMATION_REQUIRED',400);
 const transferRef=string(input.transferReference);if(!transferRef||internalReceiptReference(transferRef))fail('TRANSFER_CONFIRMATION_REQUIRED',400);
 if(req.status==='completed'){
  const done=await db.prepare("SELECT admin_id,transfer_reference FROM playza_wallet_refunds WHERE participant_id=? AND resolution='external'").bind(req.participant_id).first();
  if(done?.admin_id===session.account.id&&done.transfer_reference===transferRef)return {ok:true,status:'completed',replayed:true};
  fail('ALREADY_REFUNDED');
 }
 if(req.status!=='approved'||req.resolution!=='external'||req.reviewed_by!==session.account.id)fail('EXTERNAL_REFUND_CLAIM_REQUIRED');
 const claim=await db.prepare('SELECT * FROM playza_wallet_external_claims WHERE participant_id=?').bind(req.participant_id).first();
 if(!claim||claim.admin_id!==session.account.id||claim.user_id!==req.user_id||claim.game_id!==req.game_id||claim.total_piastres!==req.total_piastres||!req.approved_snapshot||transferRef.toLowerCase()===claim.original_payment_reference.toLowerCase())fail('EXTERNAL_REFUND_CLAIM_REQUIRED');
 // The exact paid group was verified and removed atomically with the claim.
 // Preserve the immutable liability until this same admin records the actual
 // outgoing transaction. The historic paid receipt cannot fund another refund.
 const proof=await verifiedReceipt(db,{id:req.participant_id,member_id:req.user_id,pay_receipt_url:claim.source_receipt_reference});
 const created=now();
 try{await db.batch([activeSession(db,session,true),requestGuard(db,req,'approved'),
  assert(db,"SELECT count(*) FROM playza_wallet_external_claims WHERE participant_id=? AND game_id=? AND user_id=? AND admin_id=? AND total_piastres=? AND original_payment_reference=? AND source_receipt_reference=? AND reason=?",claim.participant_id,claim.game_id,claim.user_id,claim.admin_id,claim.total_piastres,claim.original_payment_reference,claim.source_receipt_reference,claim.reason),
  assert(db,"SELECT CASE WHEN count(*)=0 THEN 1 ELSE 0 END FROM friendly_game_participants WHERE id=? OR sponsor_participant_id=?",claim.participant_id,claim.participant_id),
  receiptGuard(db,{id:req.participant_id,member_id:req.user_id,pay_receipt_url:claim.source_receipt_reference},proof),
  assert(db,"SELECT CASE WHEN count(*)=0 THEN 1 ELSE 0 END FROM playza_manual_match_payments WHERE lower(payment_reference)=lower(?)",transferRef),
  db.prepare('INSERT INTO playza_wallet_refunds(participant_id,game_id,user_id,admin_id,total_piastres,wallet_piastres,external_piastres,original_method,original_payment_reference,source_receipt_reference,participant_snapshot,transfer_reference,resolution,reason,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(req.participant_id,req.game_id,req.user_id,session.account.id,req.total_piastres,0,req.total_piastres,req.original_method,claim.original_payment_reference,claim.source_receipt_reference,req.approved_snapshot,transferRef,'external',claim.reason,created),
  db.prepare("UPDATE playza_wallet_cancellation_requests SET status='completed',completed_at=? WHERE participant_id=? AND status='approved'").bind(created,req.participant_id),assert(db,'SELECT changes()'),
  db.prepare("UPDATE friendly_games SET status=status WHERE id=? AND status<>'cancelled'").bind(req.game_id),
  db.prepare("INSERT INTO notifications(id,recipient_id,type,title,body,link,is_read,created_at) VALUES(?,?,'game_fee_reviewed','Refund completed',?,'/dashboard/wallet',0,?)").bind(crypto.randomUUID(),req.user_id,'Your administrator recorded your completed external refund.',created),
  db.prepare("INSERT INTO playza_runtime_outbox(event_key,event_type,payload,created_at) VALUES(?,'booking_refunded',?,?)").bind('refund:'+req.participant_id,JSON.stringify({participantId:req.participant_id,gameId:req.game_id,userId:req.user_id,totalPiastres:req.total_piastres,resolution:'external'}),created)
 ]);}catch{const done=await db.prepare("SELECT admin_id,transfer_reference FROM playza_wallet_refunds WHERE participant_id=? AND resolution='external'").bind(req.participant_id).first();if(done?.admin_id===session.account.id&&done.transfer_reference===transferRef)return {ok:true,status:'completed',replayed:true};fail('REFUND_CONFLICT');}
 return {ok:true,status:'completed'};
}
function proofFormat(bytes){
 if(bytes[0]===255&&bytes[1]===216&&bytes[2]===255)return ['image/jpeg','jpg'];
 if(Buffer.from(bytes.slice(0,8)).equals(Buffer.from([137,80,78,71,13,10,26,10])))return ['image/png','png'];
 if(Buffer.from(bytes.slice(0,4)).toString()==='RIFF'&&Buffer.from(bytes.slice(8,12)).toString()==='WEBP')return ['image/webp','webp'];
 fail('IMAGE_REQUIRED',415);
}
export async function uploadRefundProof(db,bucket,session,participantId,request){
 if(!isPlatformAdmin(session.account))fail('ADMIN_REQUIRED',403);
 if(!uuid(participantId))fail('NOT_FOUND',404);
 const q=await explicitRequest(db,participantId);
 if(!q||q.status!=='approved'||q.resolution!=='external'||q.reviewed_by!==session.account.id)fail('NOT_FOUND',404);
 if(q.proof_key)fail('REFUND_PROOF_EXISTS');
 if(!bucket)fail('RECEIPT_STORAGE_UNAVAILABLE',503);
 const bytes=await boundedBytes(request,5*1024*1024),[type,ext]=proofFormat(bytes);
 const key='runtime/refund-proof/'+participantId+'/'+crypto.randomUUID()+'.'+ext;
 await bucket.put(key,bytes,{httpMetadata:{contentType:type,cacheControl:'private, no-store'}});
 try{await db.batch([activeSession(db,session,true),requestGuard(db,q,'approved'),
  db.prepare("UPDATE playza_wallet_cancellation_requests SET proof_key=?,proof_content_type=? WHERE participant_id=? AND status='approved' AND proof_key IS NULL").bind(key,type,participantId),assert(db,'SELECT changes()')]);
 }catch{await bucket.delete(key);fail('REFUND_CONFLICT');}
 return {ok:true};
}
export async function readRefundProof(db,bucket,session,participantId,download=false){
 if(!uuid(participantId))fail('NOT_FOUND',404);
 const q=await explicitRequest(db,participantId),admin=isPlatformAdmin(session.account);
 if(!q||!q.proof_key||(!admin&&(q.user_id!==session.account.id||q.status!=='completed'))||!['approved','completed'].includes(q.status))fail('NOT_FOUND',404);
 if(!bucket)fail('RECEIPT_STORAGE_UNAVAILABLE',503);
 const object=await bucket.get(q.proof_key);if(!object)fail('NOT_FOUND',404);
 const ext=q.proof_content_type==='image/png'?'png':q.proof_content_type==='image/webp'?'webp':'jpg';
 return new Response(object.body,{headers:{'content-type':q.proof_content_type,'cache-control':'private, no-store','x-content-type-options':'nosniff','content-disposition':(download?'attachment':'inline')+'; filename="refund-proof.'+ext+'"','referrer-policy':'no-referrer','content-security-policy':"default-src 'none'; sandbox"}});
}
