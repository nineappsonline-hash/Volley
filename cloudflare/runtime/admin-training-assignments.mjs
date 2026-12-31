import {ApiError,uuid,isPlatformAdmin,sha256} from './security.mjs';
import {trainingCatalog} from './training-catalog.mjs';
import {slotGuard,sameProfile} from './training-booking.mjs';
import {cairoStart,piastres} from './games.mjs';
const fail=(code,status=409)=>{throw new ApiError(status,code)};
const check=(db,sql,...args)=>db.prepare('INSERT OR REPLACE INTO playza_runtime_assert(id,ok) VALUES(1,('+sql+'))').bind(...args);
const guard=(db,s)=>check(db,"SELECT count(*) FROM playza_runtime_sessions s JOIN _playza_auth_users u ON u.id=s.user_id WHERE s.user_id=? AND s.token_hash=? AND s.revoked_at IS NULL AND json_extract(u.record_json,'$.deleted_at') IS NULL AND json_extract(u.record_json,'$.email_confirmed_at') IS NOT NULL AND lower(json_extract(u.record_json,'$.email'))=? AND (json_extract(u.record_json,'$.banned_until') IS NULL OR julianday(json_extract(u.record_json,'$.banned_until'))<=julianday('now')) AND coalesce(json_extract(u.record_json,'$.is_anonymous'),0)=0",s.account.id,s.hash,s.account.email.toLowerCase());
const day=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Cairo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const add=(d,n)=>new Date(Date.parse(d+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
const active="(b.status IN('submitted','approved') OR (b.status='awaiting_payment' AND julianday(b.hold_until)>julianday('now')))";
const min=t=>Number(t.slice(0,2))*60+Number(t.slice(3,5));
const mins=c=>"(CAST(substr("+c+",1,2) AS INTEGER)*60+CAST(substr("+c+",4,2) AS INTEGER))";
const noCard=(db,id)=>check(db,"SELECT CASE WHEN count(*)=0 THEN 1 ELSE 0 END FROM kashier_orders WHERE mode='live' AND kind='academy' AND target_id=? AND status IN('pending','processing','paid','review_required')",id);
const moneyInput=(input,amount)=>{
 const method=input.method,reference=typeof input.reference==='string'?input.reference.trim():'';
 if(amount<=0||input.confirmed!==true||!['cash','instapay','e_wallet','bank_transfer','other'].includes(method)||!reference||reference.length>200||/[\u0000-\u001f]/.test(reference)||input.expectedAmountPiastres!==amount)fail('VERIFIED_COLLECTION_REQUIRED',400);
 return {method,reference};
};
const collection=(db,s,id,member,amount,p,method,reference,now)=>[
 db.prepare('INSERT INTO playza_native_admin_training_collections VALUES(?,?,?,?,?,?,?)').bind(id,member,amount,method,reference,s.account.id,now),
 db.prepare("INSERT INTO academy_member_ledger(id,academy_id,member_id,booking_id,branch_id,kind,amount,sessions,reason,actor_id,created_at) VALUES(?,?,?,?,?,'payment',?,0,'Verified administrator-recorded payment',?,?)").bind(crypto.randomUUID(),p.academy_id,member,id,p.branch_id,amount/100,s.account.id,now)
];
const memberGuard=(db,member,profile)=>check(db,"SELECT count(*) FROM profiles WHERE id=? AND role='member' AND name IS ? AND academy_id IS ? AND branch_id IS ? AND gender IS ? AND birth_date IS ? AND is_active IS ? AND subscription_sessions IS ?",member,profile.name,profile.academy_id,profile.branch_id,profile.gender,profile.birth_date,profile.is_active,profile.subscription_sessions);
const programmeGuard=(db,p)=>[
 check(db,'SELECT count(*) FROM academy_training_programs WHERE id=? AND active=1 AND schedule IS ? AND academy_id IS ? AND venue_id IS ? AND branch_id IS ? AND capacity IS ? AND monthly_price IS ? AND monthly_sessions IS ? AND trial_price IS ? AND gender IS ? AND min_age IS ? AND max_age IS ?',p.id,p.rawSchedule,p.academy_id,p.venue_id,p.branch_id,p.capacity,p.monthly_price,p.monthly_sessions,p.trial_price,p.gender,p.min_age,p.max_age),
 check(db,'SELECT count(*) FROM academies WHERE id=? AND is_public=1',p.academy_id),
 check(db,'SELECT count(*) FROM venues WHERE id=? AND approval_status=\'approved\' AND '+Object.keys(p.venueGuard).map(x=>x+' IS ?').join(' AND '),p.venue_id,...Object.values(p.venueGuard))
];
export async function adminTrainingAssignment(db,s,input){
 if(!isPlatformAdmin(s.account))fail('ADMIN_REQUIRED',403);
 const now=new Date().toISOString(),today=day();
 if(input.action==='admin-training-confirm'){
  const id=input.bookingId;if(!uuid(id))fail('INVALID_BOOKING',400);
  const b=await db.prepare("SELECT b.*,p.academy_id,p.branch_id FROM academy_training_bookings b JOIN academy_training_programs p ON p.id=b.program_id WHERE b.id=? AND json_extract(b.details,'$.admin_assigned')=1").bind(id).first();if(!b)fail('NOT_FOUND',404);
  const amount=piastres(b.amount),{method,reference}=moneyInput(input,amount);
  const previous=await db.prepare('SELECT * FROM playza_native_admin_training_collections WHERE booking_id=?').bind(id).first();if(previous){if(previous.amount_piastres===amount&&previous.method===method&&previous.reference===reference&&b.status==='approved')return {ok:true,replayed:true};fail('PAYMENT_ALREADY_RECORDED')}
  if(b.status!=='awaiting_payment'||b.receipt_path||b.pay_method||!b.hold_until||Date.parse(b.hold_until)<=Date.now()||!b.expires_on||b.expires_on<=today)fail('PAYMENT_HOLD_EXPIRED_OR_RECONCILIATION_REQUIRED');
  const slots=(await db.prepare('SELECT * FROM academy_training_booking_sessions WHERE booking_id=? ORDER BY session_date,starts_at').bind(id).all()).results;
  if(!slots.length||slots.some(x=>cairoStart(x.session_date,x.starts_at)<=Date.now()))fail('PAYMENT_HOLD_EXPIRED');
  try{await db.batch([guard(db,s),noCard(db,id),check(db,"SELECT count(*) FROM academy_training_bookings WHERE id=? AND program_id=? AND member_id=? AND amount IS ? AND status='awaiting_payment' AND hold_until IS ? AND julianday(hold_until)>julianday('now') AND receipt_path IS NULL AND pay_method IS NULL AND details IS ?",id,b.program_id,b.member_id,b.amount,b.hold_until,b.details),check(db,"SELECT count(*) FROM profiles WHERE id=? AND role='member' AND academy_id=? AND is_active=1",b.member_id,b.academy_id),check(db,"SELECT CASE WHEN count(*)=? THEN 1 ELSE 0 END FROM academy_training_booking_sessions WHERE booking_id=?",slots.length,id),...slots.map(x=>check(db,'SELECT count(*) FROM academy_training_booking_sessions WHERE booking_id=? AND program_id=? AND session_date=? AND starts_at=? AND ends_at=? AND court_number IS ?',id,b.program_id,x.session_date,x.starts_at,x.ends_at,x.court_number)),...collection(db,s,id,b.member_id,amount,b,method,reference,now),db.prepare("UPDATE academy_training_bookings SET status='approved',pay_method='admin_recorded',reviewed_by=?,reviewed_at=? WHERE id=?").bind(s.account.id,now,id)])}catch{fail('PAYMENT_RECONCILIATION_CONFLICT')}
  return {ok:true};
 }
 if(input.action!=='admin-training-assign')fail('INVALID_ACTION',400);
 const member=input.memberId,program=input.programId,request=input.requestId,count=input.sessions,paid=input.paid;
 if(!uuid(member)||!uuid(program)||!uuid(request)||![1,4,8].includes(count)||typeof paid!=='boolean'||!Number.isSafeInteger(input.expectedAmountPiastres))fail('INVALID_ASSIGNMENT',400);
 const profile=await db.prepare('SELECT * FROM profiles WHERE id=? AND role=\'member\'').bind(member).first();if(!profile)fail('MEMBER_REQUIRED',404);
 const hash=await sha256(JSON.stringify({member,program,count,paid,expected:input.expectedAmountPiastres,method:input.method??null,reference:input.reference??null,confirmed:input.confirmed===true}));
 const replay=async()=>{const prev=await db.prepare('SELECT * FROM playza_native_admin_training_requests WHERE request_id=?').bind(request).first();if(!prev)return null;if(prev.actor_id!==s.account.id||prev.input_hash!==hash)fail('REQUEST_ID_REUSED');return {ok:true,bookingId:prev.booking_id,replayed:true}};
 const prior=await replay();if(prior)return prior;
 const p=(await trainingCatalog(db,{id:program},Date.now(),false,true)).rows[0];if(!p||!p.active)fail('PROGRAM_UNAVAILABLE');
 sameProfile({...profile,is_active:1},p,today);
 if(profile.academy_id&&profile.academy_id!==p.academy_id)fail('MEMBER_ACADEMY_RECONCILIATION_REQUIRED');
 const amount=count===1?piastres(p.trial_price):Math.round(piastres(p.monthly_price)*count/p.monthly_sessions);if(!Number.isSafeInteger(amount)||amount<0||amount!==input.expectedAmountPiastres)fail('PRICE_CHANGED');
 const proof=paid&&amount>0?moneyInput(input,amount):null;
 const slots=p.slots.filter(x=>x.seats_left>0&&x.court).slice(0,count);if(slots.length!==count)fail('TRAINING_CAPACITY_CHANGED');for(let i=1;i<slots.length;i++)if(slots[i].session_date===slots[i-1].session_date&&slots[i].starts_at<slots[i-1].ends_at)fail('TRAINING_SCHEDULE_RECONCILIATION_REQUIRED');
 const id=crypto.randomUUID(),hold=new Date(Math.min(Date.now()+86400000,cairoStart(slots[0].session_date,slots[0].starts_at))).toISOString(),expires=count===1?add(slots[0].session_date,1):add(today,30);
 if(Date.parse(hold)<=Date.now())fail('TRAINING_CAPACITY_CHANGED');
 const details=JSON.stringify({program:p.name,academy:p.academy_name,academy_slug:p.academy_slug,sport:p.sport,playground:p.venue_name,address:p.venue_address,member:profile.name,sessions:slots.map(({court,...x})=>x),admin_assigned:true,session_count:count});
 try{await db.batch([guard(db,s),memberGuard(db,member,profile),...programmeGuard(db,p),
 check(db,"SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM academy_training_bookings b WHERE b.program_id=? AND b.member_id=? AND b.expires_on>? AND "+active+") THEN 1 ELSE 0 END",program,member,today),
 ...slots.flatMap(x=>[slotGuard(db,p,x),check(db,"SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM academy_training_booking_sessions x JOIN academy_training_bookings b ON b.id=x.booking_id WHERE b.member_id=? AND x.session_date=? AND "+active+" AND "+mins('x.starts_at')+"<? AND ?<"+mins('x.ends_at')+") THEN 1 ELSE 0 END",member,x.session_date,min(x.ends_at),min(x.starts_at))]),
 check(db,"SELECT CASE WHEN julianday(?)>julianday('now') THEN 1 ELSE 0 END",hold),
 db.prepare('INSERT INTO academy_training_bookings(id,program_id,member_id,kind,registered_on,expires_on,amount,details,status,hold_until,pay_method,reviewed_by,reviewed_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(id,program,member,count===1?'trial':'monthly',today,expires,amount/100,details,proof||amount===0?'approved':'awaiting_payment',hold,proof?'admin_recorded':null,proof?s.account.id:null,proof?now:null,now),
 ...slots.map(x=>db.prepare('INSERT INTO academy_training_booking_sessions(booking_id,program_id,session_date,starts_at,ends_at,court_number) VALUES(?,?,?,?,?,?)').bind(id,program,x.session_date,x.starts_at,x.ends_at,x.court)),
 ...(proof?collection(db,s,id,member,amount,p,proof.method,proof.reference,now):[]),
 db.prepare("UPDATE profiles SET academy_id=?,is_active=1 WHERE id=? AND role='member'").bind(p.academy_id,member),
 db.prepare('INSERT INTO playza_native_admin_training_requests VALUES(?,?,?,?,?)').bind(request,s.account.id,id,hash,now)
 ])}catch{const old=await replay();if(old)return old;fail('ASSIGNMENT_CONFLICT')}
 return {ok:true,bookingId:id};
}
