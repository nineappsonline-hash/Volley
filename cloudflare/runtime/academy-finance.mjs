import {ApiError,uuid,sha256} from './security.mjs';
import {requireAcademyPermission,academyPermissionGuard} from './academy-permissions.mjs';
import {piastres,cairoStart} from './games.mjs';
const fail=(code,status=409)=>{throw new ApiError(status,code)};
const check=(db,sql,...args)=>db.prepare('INSERT OR REPLACE INTO playza_runtime_assert(id,ok) VALUES(1,('+sql+'))').bind(...args);
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Cairo'}).format(new Date());
const date=v=>{if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(Date.parse(v+'T00:00:00Z'))||new Date(v+'T00:00:00Z').toISOString().slice(0,10)!==v)fail('INVALID_DATE',400);return v};
const money=v=>{const n=piastres(v===''||v==null?0:v);if(n>1000000000)fail('INVALID_AMOUNT',400);return n};
const str=(v,max)=>typeof v==='string'&&v.trim().length<=max?v.trim():'';
const audit=(db,s,aid,action,id,details,now)=>db.prepare('INSERT INTO academy_audit_log(academy_id,actor_id,action,entity_id,details,created_at) VALUES(?,?,?,?,?,?)').bind(aid,s.account.id,action,id,JSON.stringify(details),now);
const noCard=(db,b)=>check(db,"SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM kashier_orders WHERE mode='live' AND kind='academy' AND target_id=? AND status IN('pending','processing','paid','review_required')) THEN 1 ELSE 0 END",b.id);
const bookingVersion=(db,b,aid)=>check(db,"SELECT count(*) FROM academy_training_bookings b JOIN academy_training_programs p ON p.id=b.program_id WHERE b.id=? AND p.academy_id=? AND b.program_id IS ? AND b.member_id IS ? AND b.status IS ? AND b.amount IS ? AND b.hold_until IS ? AND b.expires_on IS ? AND b.receipt_path IS ? AND b.pay_method IS ?",b.id,aid,b.program_id,b.member_id,b.status,b.amount,b.hold_until,b.expires_on,b.receipt_path,b.pay_method);
const profileVersion=(db,p,aid)=>check(db,'SELECT count(*) FROM profiles WHERE id=? AND academy_id=? AND role=\'member\' AND branch_id IS ? AND subscription_sessions IS ? AND training_frozen_until IS ? AND training_frozen_from IS ?',p.id,aid,p.branch_id,p.subscription_sessions,p.training_frozen_until,p.training_frozen_from);
const guards=(db,s,aid)=>[academyPermissionGuard(db,s,aid,'finance')];
const cashBalance=`SELECT coalesce(sum(CASE WHEN kind IN('credit','credit_used') THEN round(amount*100) ELSE 0 END),0) FROM academy_member_ledger WHERE academy_id=? AND member_id=?`;
export async function academyFinance(db,s,input,aid){
 await requireAcademyPermission(db,s,aid,'finance');
 const now=new Date().toISOString(),day=today();
 if(input.action==='resolve-renewal'){
  const id=input.id,status=input.status,method=input.method;
  if(!uuid(id)||!['completed','declined'].includes(status)||status==='completed'&&(!['cash','card','wallet','bank_transfer','other'].includes(method)||input.confirmed!==true))fail('INVALID_RENEWAL',400);
  const r=await db.prepare('SELECT * FROM renewal_requests WHERE id=? AND academy_id=?').bind(id,aid).first();if(!r)fail('NOT_FOUND',404);
  if(r.status===status){if(status==='declined')return {ok:true,replayed:true};const p=await db.prepare('SELECT method FROM payments WHERE id=? AND academy_id=? AND member_id=?').bind(r.payment_id,aid,r.member_id).first();if(p?.method===method)return {ok:true,replayed:true};fail('RENEWAL_ALREADY_RESOLVED')}
  if(r.status!=='pending')fail('RENEWAL_ALREADY_RESOLVED');
  const p=await db.prepare("SELECT * FROM profiles WHERE id=? AND academy_id=? AND role='member'").bind(r.member_id,aid).first();if(!p)fail('NOT_FOUND',404);
  if(!Number.isInteger(r.sessions)||r.sessions<1||r.sessions>1000)fail('INVALID_RENEWAL',400);
  const cents=money(r.amount),paymentId=status==='completed'?crypto.randomUUID():null,steps=[...guards(db,s,aid),profileVersion(db,p,aid),check(db,"SELECT count(*) FROM renewal_requests WHERE id=? AND academy_id=? AND member_id=? AND status='pending' AND amount IS ? AND sessions IS ? AND plan_id IS ?",id,aid,p.id,r.amount,r.sessions,r.plan_id)];
  if(paymentId){
   if(p.branch_id)steps.push(check(db,'SELECT count(*) FROM academy_branches WHERE id=? AND academy_id=?',p.branch_id,aid));
   steps.push(db.prepare('INSERT INTO payments(id,member_id,academy_id,amount,payment_date,subscription_sessions,plan_id,membership_type,method,notes,branch_id,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').bind(paymentId,p.id,aid,cents/100,day,r.sessions,r.plan_id,r.sessions<=4?'half':'full',method,'Training renewal '+id,p.branch_id,now),db.prepare('UPDATE profiles SET subscription_sessions=?,membership_type=? WHERE id=? AND academy_id=?').bind(r.sessions,r.sessions<=4?'half':'full',p.id,aid));
  }
  steps.push(db.prepare('UPDATE renewal_requests SET status=?,payment_id=?,resolved_at=? WHERE id=? AND academy_id=?').bind(status,paymentId,now,id,aid),audit(db,s,aid,'training_renewal',id,{status,payment:paymentId},now));
  try{await db.batch(steps)}catch{fail('RENEWAL_CONFLICT')}return {ok:true};
 }
 if(input.action!=='adjust-membership')fail('INVALID_ACTION',400);
 const id=input.requestId,member=input.memberId,kind=input.kind,d=input.details??{};
 if(!uuid(id)||!uuid(member)||!['credit','credit_used','refund','makeup','freeze','resume','cancel'].includes(kind)||!d||typeof d!=='object'||Array.isArray(d))fail('INVALID_ADJUSTMENT',400);
 const reason=str(d.reason,1000),bid=d.booking_id||null,payid=d.payment_id||null,ref=kind==='refund'?str(d.transfer_reference,200):null;
 if(!reason||bid&&!uuid(bid)||payid&&!uuid(payid)||bid&&payid||kind==='refund'&&(!ref||d.confirmed!==true))fail('ADJUSTMENT_CONFIRMATION_REQUIRED',400);
 const value=money(d.amount),until=kind==='freeze'?date(d.until):null;
 const hash=await sha256(JSON.stringify({member,kind,value,reason,bid,payid,until,ref}));
 const getPrior=()=>db.prepare('SELECT academy_id,member_id,input_hash,ledger_id FROM playza_native_academy_adjustments WHERE request_id=?').bind(id).first();
 const prior=await getPrior();if(prior){if(prior.academy_id===aid&&prior.member_id===member&&prior.input_hash===hash)return {id:prior.ledger_id,replayed:true};fail('REQUEST_ID_REUSED')}
 const p=await db.prepare('SELECT * FROM profiles WHERE id=?').bind(member).first();if(!p)fail('NOT_FOUND',404);
 let b=null,payment=null,branch=p.branch_id,steps=[...guards(db,s,aid)],amount=0;
 if(bid){b=await db.prepare('SELECT b.*,p.branch_id FROM academy_training_bookings b JOIN academy_training_programs p ON p.id=b.program_id WHERE b.id=? AND b.member_id=? AND p.academy_id=?').bind(bid,member,aid).first();if(!b)fail('NOT_FOUND',404);branch=b.branch_id;steps.push(bookingVersion(db,b,aid))}
 else{if(p.academy_id!==aid||p.role!=='member')fail('NOT_FOUND',404);steps.push(profileVersion(db,p,aid))}
 if(payid){payment=await db.prepare('SELECT * FROM payments WHERE id=? AND academy_id=? AND member_id=?').bind(payid,aid,member).first();if(!payment)fail('NOT_FOUND',404);branch=payment.branch_id;steps.push(check(db,'SELECT count(*) FROM payments WHERE id=? AND academy_id=? AND member_id=? AND amount IS ? AND branch_id IS ?',payid,aid,member,payment.amount,payment.branch_id))}
 if(branch)steps.push(check(db,'SELECT count(*) FROM academy_branches WHERE id=? AND academy_id=?',branch,aid));
 const entry=crypto.randomUUID();
 if(kind==='credit'){if(value<=0||payid)fail('INVALID_CREDIT',400);amount=value}
 if(kind==='refund'){
  if(value<=0||!b&&!payment)fail('VERIFIED_PAYMENT_REQUIRED',400);
  if(b){
   if(!['approved','cancelled'].includes(b.status))fail('VERIFIED_PAYMENT_REQUIRED');
   // A training cash payment must be known by its exact receipt claim and
   // immutable payment ledger, or by an approved native payment record.
   const proof="SELECT CASE WHEN EXISTS(SELECT 1 FROM playza_native_training_payments WHERE booking_id=? AND user_id=? AND status='approved' AND amount_piastres=?) OR EXISTS(SELECT 1 FROM playza_runtime_receipt_claims c JOIN playza_runtime_uploads u ON u.object_key=c.object_key AND u.owner_id=c.user_id JOIN playza_runtime_receipt_hashes h ON h.object_key=u.object_key AND h.owner_id=u.owner_id WHERE c.participant_id=? AND c.user_id=? AND c.object_key=?) THEN 1 ELSE 0 END";
   steps.push(check(db,proof,b.id,member,money(b.amount),b.id,member,b.receipt_path));
   const paid=await db.prepare("SELECT branch_id FROM academy_member_ledger WHERE booking_id=? AND academy_id=? AND member_id=? AND kind='payment' LIMIT 1").bind(b.id,aid,member).first();if(!paid)fail('VERIFIED_PAYMENT_REQUIRED');branch=paid.branch_id;if(branch)steps.push(check(db,'SELECT count(*) FROM academy_branches WHERE id=? AND academy_id=?',branch,aid));
   steps.push(check(db,"SELECT CASE WHEN coalesce(sum(round(amount*100)),0)>=? THEN 1 ELSE 0 END FROM academy_member_ledger WHERE academy_id=? AND member_id=? AND booking_id=? AND kind IN('payment','refund')",value,aid,member,b.id));
  }else steps.push(check(db,"SELECT CASE WHEN ?+coalesce(sum(round(amount*100)),0)>=? THEN 1 ELSE 0 END FROM academy_member_ledger WHERE academy_id=? AND member_id=? AND payment_id=? AND kind='refund'",money(payment.amount),value,aid,member,payid));
  amount=-value;
 }
 if(kind==='credit_used'){
  if(!b||b.status!=='awaiting_payment'||b.receipt_path||b.pay_method||money(b.amount)<=0||Date.parse(b.hold_until)<=Date.now()||!b.expires_on||b.expires_on<=day)fail('UNEXPIRED_UNPAID_BOOKING_REQUIRED');
  const slotRows=(await db.prepare('SELECT session_date,starts_at,ends_at,court_number FROM academy_training_booking_sessions WHERE booking_id=? AND program_id=? ORDER BY session_date,starts_at').bind(b.id,b.program_id).all()).results;
  if(!slotRows.length||slotRows.length>100||slotRows.some(x=>!x.court_number||cairoStart(x.session_date,x.starts_at)<=Date.now()))fail('TRAINING_RESERVATION_RECONCILIATION_REQUIRED');
  // Credit funding is permitted only against a native, still-held reservation;
  // imported unpaid reservations need exact reconciliation before collecting.
  steps.push(check(db,'SELECT count(*) FROM playza_native_training_requests WHERE booking_id=? AND user_id=?',b.id,member),check(db,'SELECT CASE WHEN count(*)=? THEN 1 ELSE 0 END FROM academy_training_booking_sessions WHERE booking_id=? AND program_id=?',slotRows.length,b.id,b.program_id));
  for(const x of slotRows)steps.push(check(db,'SELECT count(*) FROM academy_training_booking_sessions WHERE booking_id=? AND program_id=? AND session_date=? AND starts_at=? AND ends_at=? AND court_number=?',b.id,b.program_id,x.session_date,x.starts_at,x.ends_at,x.court_number));
  amount=-money(b.amount);
  steps.push(noCard(db,b),check(db,"SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM playza_native_training_payments WHERE booking_id=? AND status<>'rejected') THEN 1 ELSE 0 END",b.id),check(db,"SELECT CASE WHEN julianday(?)>julianday('now') THEN 1 ELSE 0 END",b.hold_until),check(db,"SELECT CASE WHEN ("+cashBalance+")>=? THEN 1 ELSE 0 END",aid,member,-amount));
 }
 if(['freeze','resume','makeup'].includes(kind)||kind==='cancel'&&!b){
  if(b||payment)fail('LEGACY_PACKAGE_REQUIRED',400);
  if(kind==='freeze'){const limit=new Date(Date.parse(day+'T00:00:00Z')+90*86400000).toISOString().slice(0,10);if(until<day||until>limit)fail('INVALID_FREEZE',400);steps.push(db.prepare('UPDATE profiles SET training_frozen_until=?,training_frozen_from=? WHERE id=? AND academy_id=?').bind(until,day,member,aid))}
  if(kind==='resume')steps.push(db.prepare('UPDATE profiles SET training_frozen_until=NULL,training_frozen_from=NULL WHERE id=? AND academy_id=?').bind(member,aid));
  if(kind==='makeup')steps.push(db.prepare('UPDATE profiles SET subscription_sessions=coalesce(subscription_sessions,0)+1 WHERE id=? AND academy_id=?').bind(member,aid));
  if(kind==='cancel')steps.push(db.prepare('UPDATE profiles SET subscription_sessions=0 WHERE id=? AND academy_id=?').bind(member,aid));
 }
 if(kind==='cancel'&&b){
  if(!['awaiting_payment','approved'].includes(b.status)||b.status==='awaiting_payment'&&b.receipt_path)fail('TRAINING_PAYMENT_RECONCILIATION_REQUIRED');
  steps.push(noCard(db,b),check(db,"SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM playza_native_training_payments WHERE booking_id=? AND status='pending') THEN 1 ELSE 0 END",b.id));
 }
 steps.push(db.prepare('INSERT INTO playza_native_academy_adjustments(request_id,academy_id,member_id,input_hash,ledger_id,refund_reference,created_at) VALUES(?,?,?,?,?,?,?)').bind(id,aid,member,hash,entry,ref,now),
  db.prepare('INSERT INTO academy_member_ledger(id,academy_id,member_id,booking_id,payment_id,branch_id,kind,amount,sessions,reason,actor_id,request_id,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(entry,aid,member,bid,payid,branch,kind,amount/100,kind==='makeup'?1:0,reason,s.account.id,id,now));
 if(kind==='credit_used')steps.push(db.prepare("UPDATE academy_training_bookings SET status='approved',reviewed_at=?,reviewed_by=?,review_note='Paid using academy credit' WHERE id=?").bind(now,s.account.id,b.id),db.prepare("INSERT INTO academy_member_ledger(id,academy_id,member_id,booking_id,branch_id,kind,amount,sessions,reason,actor_id,created_at) VALUES(?,?,?,?,?,'payment',0,0,'Paid by academy credit; no new cash',?,?)").bind(crypto.randomUUID(),aid,member,b.id,branch,s.account.id,now));
 if(kind==='cancel'&&b)steps.push(db.prepare("UPDATE academy_training_bookings SET status='cancelled' WHERE id=?").bind(b.id));
 steps.push(audit(db,s,aid,'membership_'+kind,member,{ledger:entry,amount:amount/100,booking:bid,payment:payid,until},now));
 try{await db.batch(steps)}catch{const p=await getPrior();if(p?.academy_id===aid&&p.member_id===member&&p.input_hash===hash)return {id:p.ledger_id,replayed:true};fail('FINANCIAL_RECONCILIATION_REQUIRED')}
 return {id:entry};
}
