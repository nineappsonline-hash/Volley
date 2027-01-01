import {ApiError,uuid,isPlatformAdmin,accountAllowed} from './security.mjs';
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
async function verifiedGroup(db,participantId){
 const root=await db.prepare('SELECT * FROM friendly_game_participants WHERE id=?').bind(participantId).first();
 if(!root||!uuid(root.member_id)||root.role!=='player'||root.sponsor_participant_id!==null||root.is_waitlisted!==0||root.pay_status!=='approved')fail('NOT_REFUNDABLE_BOOKING');
 const game=await db.prepare('SELECT id,title,creator_id,host_pays,game_date,start_time,status,max_players,share_price FROM friendly_games WHERE id=?').bind(root.game_id).first();
 if(!upcoming(game)||game.host_pays!==0||root.member_id===game.creator_id)fail('NOT_REFUNDABLE_BOOKING');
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
 return {participantId:root.id,gameId:game.id,title:game.title,gameDate:game.game_date,startTime:game.start_time,totalPiastres:total,players:rows.length,method,requestedAt,
 ...(admin?{payerName:root.player_name??'Player',payerId:root.member_id,receiptReference:method==='wallet'?null:root.pay_receipt_url,verifiedPaymentReference:internalReceiptReference(group.verifiedReference)?null:group.verifiedReference??null}:{})};
}
export async function walletAccount(db,session){
 const uid=session.account.id;
 const ledger=await db.prepare('SELECT event_key,game_id,kind,delta_piastres,created_at FROM playza_wallet_entries WHERE user_id=? ORDER BY created_at DESC,event_key DESC LIMIT 100').bind(uid).all();
 const refunds=await db.prepare('SELECT participant_id,game_id,total_piastres,wallet_piastres,external_piastres,resolution,created_at FROM playza_wallet_refunds WHERE user_id=? ORDER BY created_at DESC LIMIT 100').bind(uid).all();
 const bookings=await db.prepare("SELECT p.id FROM friendly_game_participants p JOIN friendly_games g ON g.id=p.game_id WHERE p.member_id=? AND p.role='player' AND p.pay_status='approved' AND p.is_waitlisted=0 AND g.status IN ('open','full') AND g.game_date>=date('now','-1 day') ORDER BY g.game_date,g.start_time LIMIT 100").bind(uid).all();
 const eligible=[];
 for(const p of bookings.results){try{const group=await verifiedGroup(db,p.id);const req=await db.prepare('SELECT requested_at FROM playza_wallet_cancellation_requests WHERE participant_id=?').bind(p.id).first();eligible.push(publicCandidate(group,req?.requested_at));}catch(error){if(!(error instanceof ApiError))throw error;}}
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
 if(!input||!uuid(input.participantId)||Object.keys(input).some(k=>k!=='participantId'))fail('INVALID_BOOKING',400);
 const root=await db.prepare('SELECT * FROM friendly_game_participants WHERE id=? AND member_id=?').bind(input.participantId,session.account.id).first();
 if(!root)fail('NOT_FOUND',404);
 const group=await verifiedGroup(db,root.id);
 // Request only; do not silently release a paid seat or promise/transfer money.
 // Existing 24-hour self-cancel window remains; admin can make exceptions.
 if(cairoStart(group.game.game_date,group.game.start_time)-Date.now()<24*3600000)fail('CONTACT_ADMIN');
 try{await db.batch([activeSession(db,session),
 db.prepare("INSERT OR IGNORE INTO playza_wallet_cancellation_requests(participant_id,user_id,game_id,requested_at) SELECT id,member_id,game_id,? FROM friendly_game_participants WHERE id=? AND member_id=? AND pay_status='approved'").bind(now(),root.id,session.account.id)]);}
 catch{fail('CANCELLATION_REQUEST_FAILED');}
 if(!await db.prepare('SELECT participant_id FROM playza_wallet_cancellation_requests WHERE participant_id=? AND user_id=?').bind(root.id,session.account.id).first())fail('CANCELLATION_REQUEST_FAILED');
 return {ok:true};
}
export async function adminRefundCandidates(db,session){
 if(!isPlatformAdmin(session.account))fail('ADMIN_REQUIRED',403);
 const list=await db.prepare("SELECT p.id,p.game_id,p.player_name,g.title,c.requested_at FROM friendly_game_participants p JOIN friendly_games g ON g.id=p.game_id LEFT JOIN playza_wallet_cancellation_requests c ON c.participant_id=p.id WHERE p.member_id IS NOT NULL AND p.role='player' AND p.is_waitlisted=0 AND p.pay_status='approved' AND p.pay_method IN ('wallet','instapay','e_wallet') AND p.share_amount>0 AND g.status IN ('open','full') AND g.game_date>=date('now','-1 day') ORDER BY c.requested_at IS NULL,c.requested_at,g.game_date,g.start_time LIMIT 100").all();
 const candidates=[],blocked=[];
 for(const row of list.results){try{const candidate=publicCandidate(await verifiedGroup(db,row.id),row.requested_at,true);const claim=await db.prepare('SELECT admin_id,total_piastres,original_payment_reference,reason,claimed_at FROM playza_wallet_external_claims WHERE participant_id=?').bind(row.id).first();candidates.push({...candidate,externalClaim:claim?{ownedByMe:claim.admin_id===session.account.id,claimedAt:claim.claimed_at,...(claim.admin_id===session.account.id?{totalPiastres:claim.total_piastres,originalPaymentReference:claim.original_payment_reference,reason:claim.reason}:{})}:null});}catch(error){if(!(error instanceof ApiError))throw error;blocked.push({participantId:row.id,gameId:row.game_id,payerName:row.player_name,title:row.title,requestedAt:row.requested_at,blocker:error.code});}}
 const audit=await db.prepare('SELECT participant_id,game_id,user_id,admin_id,total_piastres,wallet_piastres,external_piastres,original_method,original_payment_reference,source_receipt_reference,participant_snapshot,transfer_reference,resolution,reason,created_at FROM playza_wallet_refunds ORDER BY created_at DESC LIMIT 100').all();
 const pendingClaims=await db.prepare('SELECT c.participant_id,c.game_id,c.admin_id,c.total_piastres,c.claimed_at FROM playza_wallet_external_claims c WHERE NOT EXISTS(SELECT 1 FROM playza_wallet_refunds r WHERE r.participant_id=c.participant_id) ORDER BY c.claimed_at LIMIT 100').all();
 return {candidates,blocked,refunds:audit.results,pendingClaims:pendingClaims.results.map(c=>({participantId:c.participant_id,gameId:c.game_id,totalPiastres:c.total_piastres,claimedAt:c.claimed_at,ownedByMe:c.admin_id===session.account.id}))};
}
function groupGuards(db,session,group){
 const {root,game,rows,total,method,provenance,verifiedReference}=group;
 return [activeSession(db,session,true),
  assert(db,"SELECT count(*) FROM friendly_games WHERE id=? AND creator_id IS ? AND status IN ('open','full') AND host_pays=0 AND game_date IS ? AND start_time IS ?",game.id,game.creator_id,game.game_date,game.start_time),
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
 const group=await verifiedGroup(db,input.participantId),{root,game,total,method}=group;
 const existing=await db.prepare('SELECT * FROM playza_wallet_external_claims WHERE participant_id=?').bind(input.participantId).first();
 if(existing){if(sameClaim(existing,session,input,originalRef,reason))return {ok:true,replayed:true};fail('EXTERNAL_REFUND_LOCKED');}
 if(method==='wallet')fail('WALLET_REFUND_ONLY');
 if(total!==input.confirmedAmountPiastres)fail('REFUND_AMOUNT_MISMATCH');
 if(group.verifiedReference&&!internalReceiptReference(group.verifiedReference)&&originalRef!==group.verifiedReference)fail('PAYMENT_REFERENCE_MISMATCH');
 try{await db.batch([...groupGuards(db,session,group),
 assert(db,"SELECT CASE WHEN count(*)=0 THEN 1 ELSE 0 END FROM playza_manual_match_payments WHERE lower(payment_reference)=lower(?) AND participant_id<>?",originalRef,root.id),
 db.prepare('INSERT INTO playza_wallet_external_claims(participant_id,game_id,user_id,admin_id,total_piastres,original_payment_reference,source_receipt_reference,reason,claimed_at) VALUES(?,?,?,?,?,?,?,?,?)').bind(root.id,game.id,root.member_id,session.account.id,total,originalRef,root.pay_receipt_url,reason,now())]);}
 catch{const replay=await db.prepare('SELECT * FROM playza_wallet_external_claims WHERE participant_id=?').bind(root.id).first();if(replay&&sameClaim(replay,session,input,originalRef,reason))return {ok:true,replayed:true};fail('EXTERNAL_REFUND_LOCKED');}
 return {ok:true,replayed:false};
}
function sameRefund(row,input,originalRef,transferRef){
 return row.resolution===input.resolution&&row.total_piastres===input.confirmedAmountPiastres&&row.original_payment_reference===(originalRef||null)&&row.transfer_reference===(transferRef||null);
}
export async function resolveRefund(db,session,input){
 if(!isPlatformAdmin(session.account))fail('ADMIN_REQUIRED',403);
 if(!input||!uuid(input.participantId)||!['wallet','external'].includes(input.resolution)||input.confirmedPayment!==true||!Number.isSafeInteger(input.confirmedAmountPiastres)||input.confirmedAmountPiastres<=0||Object.keys(input).some(k=>!['participantId','resolution','confirmedPayment','confirmedAmountPiastres','originalPaymentReference','transferReference','transferCompleted','reason'].includes(k)))fail('INVALID_REFUND',400);
 const originalRef=string(input.originalPaymentReference),transferRef=string(input.transferReference),reason=string(input.reason,500);
 if(!reason)fail('REFUND_REASON_REQUIRED',400);
 if(internalReceiptReference(originalRef)||internalReceiptReference(transferRef))fail('PAYMENT_REFERENCE_REQUIRED',400);
 if(input.resolution==='external'&&(input.transferCompleted!==true||!transferRef))fail('TRANSFER_CONFIRMATION_REQUIRED',400);
 if(input.resolution==='wallet'&&(transferRef||input.transferCompleted===true))fail('INVALID_REFUND',400);
 const previous=await db.prepare('SELECT * FROM playza_wallet_refunds WHERE participant_id=?').bind(input.participantId).first();
 if(previous){if((previous.resolution!=='external'||previous.admin_id===session.account.id)&&sameRefund(previous,input,originalRef,transferRef))return {ok:true,replayed:true};fail('ALREADY_REFUNDED');}
 const group=await verifiedGroup(db,input.participantId),{root,game,rows,total,method}=group;
 if(input.confirmedAmountPiastres!==total)fail('REFUND_AMOUNT_MISMATCH');
 if(group.verifiedReference&&!internalReceiptReference(group.verifiedReference)&&originalRef!==group.verifiedReference)fail('PAYMENT_REFERENCE_MISMATCH');
 if(method==='wallet'&&(input.resolution!=='wallet'||originalRef))fail('WALLET_REFUND_ONLY');
 if(method!=='wallet'&&!originalRef)fail('PAYMENT_REFERENCE_REQUIRED',400);
 const externalClaim=await db.prepare('SELECT * FROM playza_wallet_external_claims WHERE participant_id=?').bind(root.id).first();
 if(input.resolution==='external'&&(!externalClaim||!sameClaim(externalClaim,session,input,originalRef,reason)))fail('EXTERNAL_REFUND_CLAIM_REQUIRED');
 if(input.resolution==='wallet'&&externalClaim)fail('EXTERNAL_REFUND_LOCKED');
 const wallet=input.resolution==='wallet'?total:0,external=total-wallet,created=now();
 const commands=[...groupGuards(db,session,group),
  assert(db,"SELECT CASE WHEN count(*)=0 THEN 1 ELSE 0 END FROM playza_manual_match_payments WHERE lower(payment_reference)=lower(?) AND participant_id<>?",originalRef,root.id),
  db.prepare('INSERT INTO playza_wallet_refunds(participant_id,game_id,user_id,admin_id,total_piastres,wallet_piastres,external_piastres,original_method,original_payment_reference,source_receipt_reference,participant_snapshot,transfer_reference,resolution,reason,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
   .bind(root.id,game.id,root.member_id,session.account.id,total,wallet,external,method,originalRef||null,root.pay_receipt_url||null,JSON.stringify(rows.map(p=>({id:p.id,sharePiastres:piastres(p.share_amount),memberId:p.member_id,sponsorId:p.sponsor_participant_id}))),transferRef||null,input.resolution,reason,created),
 ];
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
