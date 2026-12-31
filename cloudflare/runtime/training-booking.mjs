import {requireAcademyPermission,academyPermissionGuard} from './academy-permissions.mjs';
import {ApiError,uuid,sha256,isPlatformAdmin} from './security.mjs';
import {cairoStart,piastres} from './games.mjs';
import {trainingCatalog} from './training-catalog.mjs';
const fail=(code,status=409)=>{throw new ApiError(status,code)};
const assert=(db,sql,...args)=>db.prepare('INSERT OR REPLACE INTO playza_runtime_assert(id,ok) VALUES(1,('+sql+'))').bind(...args);
const active="json_extract(u.record_json,'$.deleted_at') IS NULL AND (json_extract(u.record_json,'$.banned_until') IS NULL OR julianday(json_extract(u.record_json,'$.banned_until'))<=julianday('now')) AND coalesce(json_extract(u.record_json,'$.is_anonymous'),0)=0";
const guard=(db,s,admin=false)=>assert(db,`SELECT count(*) FROM playza_runtime_sessions s JOIN _playza_auth_users u ON u.id=s.user_id WHERE s.user_id=? AND s.token_hash=? AND s.revoked_at IS NULL AND ${active}${admin?" AND lower(json_extract(u.record_json,'$.email'))=? AND json_extract(u.record_json,'$.email_confirmed_at') IS NOT NULL":''}`,s.account.id,s.hash,...(admin?[s.account.email.toLowerCase()]:[]));
const dateNow=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Cairo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const add=(d,n)=>new Date(Date.parse(d+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
const min=t=>Number(t.slice(0,2))*60+Number(t.slice(3,5));
const mins=col=>"(CAST(substr("+col+",1,2) AS INTEGER)*60+CAST(substr("+col+",4,2) AS INTEGER))";
const clash=(t,d)=>`(${t} IS NULL OR ${d} IS NULL OR (${mins(t)}<? AND ?<${mins(t)}+${d}))`;
const bookingActive="(b.status IN('submitted','approved') OR (b.status='awaiting_payment' AND julianday(b.hold_until)>julianday('now')))";
const clean=(v,max=300)=>typeof v==='string'&&v.trim().length<=max?v.trim():'';
export function sameProfile(p,program,today){
 if(!p||!p.is_active||!['member','admin','super_admin'].includes(p.role))fail('ACTIVE_MEMBER_REQUIRED',403);
 if(program.gender!=='mixed'&&program.gender!==p.gender)fail('TRAINING_GENDER_REQUIRED');
 if(program.min_age!=null||program.max_age!=null){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(p.birth_date??''))fail('PROFILE_BIRTH_DATE_REQUIRED');
  const [y,m,d]=today.split('-').map(Number),[by,bm,bd]=p.birth_date.split('-').map(Number),age=y-by-(m<bm||m===bm&&d<bd?1:0);
  if(age<(program.min_age??0)||age>(program.max_age??150))fail('TRAINING_AGE_REQUIRED');
 }
}
const overlapQuery=`SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM academy_training_bookings b WHERE b.program_id=? AND b.member_id=? AND b.expires_on>? AND ${bookingActive}
 AND (b.kind='monthly' OR ?='monthly' OR EXISTS(SELECT 1 FROM academy_training_booking_sessions bs WHERE bs.booking_id=b.id AND bs.session_date=? AND substr(bs.starts_at,1,5)=?))) THEN 1 ELSE 0 END`;
export function slotGuard(db,p,s){
 const day=s.session_date,court=s.court,start=min(s.starts_at),end=min(s.ends_at);
 return assert(db,`SELECT CASE WHEN
 NOT EXISTS(SELECT 1 FROM friendly_games f WHERE f.playground_id=? AND f.game_date=? AND coalesce(f.status,'')<>'cancelled' AND coalesce(f.court_number,1)=? AND ${clash('f.start_time','coalesce(f.duration_hours,1)*60')})
 AND NOT EXISTS(SELECT 1 FROM venue_rentals r WHERE r.venue_id=? AND r.rental_date=? AND coalesce(r.court_number,1)=? AND ${clash('r.start_time','r.hours*60')})
 AND NOT EXISTS(SELECT 1 FROM training_sessions x WHERE x.venue_id=? AND x.date=? AND coalesce(x.status,'')<>'canceled' AND coalesce(x.court_number,1)=? AND ${clash('x.time','x.duration_minutes')})
 AND NOT EXISTS(SELECT 1 FROM academy_training_booking_sessions bs JOIN academy_training_bookings b ON b.id=bs.booking_id JOIN academy_training_programs tp ON tp.id=bs.program_id
 WHERE tp.venue_id=? AND bs.session_date=? AND coalesce(bs.court_number,1)=? AND ${bookingActive}
 AND (bs.starts_at IS NULL OR bs.ends_at IS NULL OR (${mins('bs.starts_at')}<? AND ?<${mins('bs.ends_at')}))
 AND NOT (bs.program_id=? AND substr(bs.starts_at,1,5)=? AND substr(bs.ends_at,1,5)=?))
 AND NOT EXISTS(SELECT 1 FROM academy_training_booking_sessions bs JOIN academy_training_bookings b ON b.id=bs.booking_id WHERE bs.program_id=? AND bs.session_date=? AND substr(bs.starts_at,1,5)=? AND ${bookingActive} AND (coalesce(bs.court_number,1)<>? OR substr(bs.ends_at,1,5)<>?))
 AND (SELECT count(*) FROM academy_training_booking_sessions bs JOIN academy_training_bookings b ON b.id=bs.booking_id WHERE bs.program_id=? AND bs.session_date=? AND substr(bs.starts_at,1,5)=? AND ${bookingActive})<?
 THEN 1 ELSE 0 END`,...Array.from({length:4},()=>[p.venue_id,day,court,end,start]).flat(),p.id,s.starts_at.slice(0,5),s.ends_at.slice(0,5),p.id,day,s.starts_at.slice(0,5),court,s.ends_at.slice(0,5),p.id,day,s.starts_at.slice(0,5),p.capacity);
}
async function lookup(db,owner,id){
 const b=await db.prepare('SELECT * FROM academy_training_bookings WHERE id=? AND member_id=?').bind(id,owner).first();
 if(!b)fail('NOT_FOUND',404);return {...b,details:JSON.parse(b.details)};
}
export async function reserveTraining(db,session,input){
 const {programId,requestId,kind,trialDate=null,trialTime=null,expectedAmountPiastres}=input,owner=session.account.id;
 if(!uuid(programId)||!uuid(requestId)||!['trial','monthly'].includes(kind)||!Number.isSafeInteger(expectedAmountPiastres)||expectedAmountPiastres<0||expectedAmountPiastres>1000000000||kind==='trial'&&(!/^\d{4}-\d{2}-\d{2}$/.test(trialDate??'')||!/^\d{2}:\d{2}(?::00)?$/.test(trialTime??''))||kind==='monthly'&&(trialDate!==null||trialTime!==null))fail('INVALID_TRAINING_BOOKING',400);
 const hash=await sha256(JSON.stringify({programId,kind,trialDate,trialTime,expectedAmountPiastres}));
 const replay=async()=>{const req=await db.prepare('SELECT * FROM playza_native_training_requests WHERE user_id=? AND request_id=?').bind(owner,requestId).first();if(!req)return null;if(req.input_hash!==hash)fail('REQUEST_ID_REUSED');return lookup(db,owner,req.booking_id)};
 const previous=await replay();if(previous)return {booking:previous,replayed:true};
 const {rows}=await trainingCatalog(db,{id:programId},Date.now(),false,true),p=rows[0];if(!p)fail('PROGRAM_UNAVAILABLE');
 const today=dateNow(),profile=await db.prepare('SELECT id,name,role,is_active,gender,birth_date FROM profiles WHERE id=?').bind(owner).first();sameProfile(profile,p,today);
 const amount=piastres(kind==='monthly'?p.monthly_price:p.trial_price);if(amount!==expectedAmountPiastres)fail('PRICE_CHANGED');
 const slots=p.slots.filter(s=>s.seats_left>0&&s.court!=null&&(kind==='monthly'||(s.session_date===trialDate&&s.starts_at.slice(0,5)===trialTime.slice(0,5)))).slice(0,kind==='monthly'?p.monthly_sessions:1);
 if(!Number.isInteger(p.monthly_sessions)||p.monthly_sessions<1||p.monthly_sessions>30||slots.length!==(kind==='monthly'?p.monthly_sessions:1))fail('TRAINING_CAPACITY_CHANGED');
 for(let i=1;i<slots.length;i++)if(slots[i].session_date===slots[i-1].session_date&&slots[i].starts_at<slots[i-1].ends_at)fail('TRAINING_SCHEDULE_RECONCILIATION_REQUIRED');
 const id=crypto.randomUUID(),created=new Date().toISOString(),hold=new Date(Math.min(Date.now()+86400000,cairoStart(slots[0].session_date,slots[0].starts_at))).toISOString(),expires=kind==='monthly'?add(today,30):add(trialDate,1);
 if(Date.parse(hold)<=Date.now())fail('TRAINING_CAPACITY_CHANGED');
 const details=JSON.stringify({program:p.name,academy:p.academy_name,academy_slug:p.academy_slug,sport:p.sport,playground:p.venue_name,address:p.venue_address,member:profile.name,sessions:slots.map(({court,...s})=>s)});
 const fields=['academy_id','sport_id','venue_id','name','monthly_sessions','monthly_price','trial_price','capacity','gender','min_age','max_age'];
 try{await db.batch([guard(db,session),
  assert(db,'SELECT count(*) FROM academy_training_programs WHERE id=? AND active=1 AND schedule IS ? AND '+fields.map(x=>x+' IS ?').join(' AND '),p.id,p.rawSchedule,...fields.map(x=>p[x])),
  assert(db,'SELECT count(*) FROM academies WHERE id=? AND is_public=1 AND name IS ? AND slug IS ?',p.academy_id,p.academy_name,p.academy_slug),
  assert(db,'SELECT count(*) FROM venues WHERE id=? AND approval_status=\'approved\' AND '+Object.keys(p.venueGuard).map(x=>x+' IS ?').join(' AND '),p.venue_id,...Object.values(p.venueGuard)),
  assert(db,'SELECT count(*) FROM profiles WHERE id=? AND name IS ? AND role IS ? AND is_active IS ? AND gender IS ? AND birth_date IS ?',owner,profile.name,profile.role,profile.is_active,profile.gender,profile.birth_date),
  assert(db,overlapQuery,p.id,owner,today,kind,trialDate,trialTime?.slice(0,5)??null),
  assert(db,"SELECT CASE WHEN julianday(?)>julianday('now') THEN 1 ELSE 0 END",hold),
  ...slots.map(s=>slotGuard(db,p,s)),
  db.prepare('INSERT INTO academy_training_bookings(id,program_id,member_id,kind,registered_on,expires_on,amount,details,status,hold_until,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)').bind(id,p.id,owner,kind,today,expires,amount/100,details,amount===0?'approved':'awaiting_payment',hold,created),
  ...slots.map(s=>db.prepare('INSERT INTO academy_training_booking_sessions(booking_id,program_id,session_date,starts_at,ends_at,court_number) VALUES(?,?,?,?,?,?)').bind(id,p.id,s.session_date,s.starts_at,s.ends_at,s.court)),
  db.prepare('INSERT INTO playza_native_training_requests(user_id,request_id,booking_id,input_hash,created_at) VALUES(?,?,?,?,?)').bind(owner,requestId,id,hash,created)
 ]);}catch{const prev=await replay();if(prev)return {booking:prev,replayed:true};fail('TRAINING_BOOKING_CONFLICT')}
 return {booking:await lookup(db,owner,id),replayed:false};
}
async function proof(db,bucket,b,key){
 if(!bucket||!clean(key,500))fail('RECEIPT_REQUIRED');
 const meta=await db.prepare('SELECT u.object_key,u.owner_id,u.content_type,u.byte_length,h.sha256 FROM playza_runtime_uploads u JOIN playza_runtime_receipt_hashes h ON h.object_key=u.object_key AND h.owner_id=u.owner_id WHERE u.object_key=? AND u.owner_id=?').bind(key,b.member_id).first();
 if(!meta||!Number.isInteger(meta.byte_length)||meta.byte_length<1||meta.byte_length>5242880||!['image/png','image/jpeg','image/webp'].includes(meta.content_type))fail('RECEIPT_RECONCILIATION_REQUIRED');
 const o=await bucket.get(key);if(!o)fail('RECEIPT_NOT_FOUND');
 const bytes=typeof o.arrayBuffer==='function'?new Uint8Array(await o.arrayBuffer()):o.body instanceof Uint8Array?o.body:null;
 if(!bytes||bytes.length!==meta.byte_length||await sha256(bytes)!==meta.sha256)fail('RECEIPT_RECONCILIATION_REQUIRED');
 return meta;
}
const proofGuard=(db,b,key,meta)=>assert(db,'SELECT count(*) FROM playza_runtime_uploads u JOIN playza_runtime_receipt_hashes h ON h.object_key=u.object_key AND h.owner_id=u.owner_id WHERE u.object_key=? AND u.owner_id=? AND h.sha256=? AND u.byte_length=?',key,b.member_id,meta.sha256,meta.byte_length);
const noCard=(db,b)=>assert(db,"SELECT CASE WHEN count(*)=0 THEN 1 ELSE 0 END FROM kashier_orders WHERE mode='live' AND kind='academy' AND target_id=? AND status IN ('pending','processing','paid','review_required')",b.id);
function paymentGuard(db,b){return assert(db,'SELECT count(*) FROM academy_training_bookings WHERE id=? AND program_id IS ? AND member_id IS ? AND kind IS ? AND amount IS ? AND status IS ? AND hold_until IS ? AND expires_on IS ? AND receipt_path IS ? AND pay_method IS ?',b.id,b.program_id,b.member_id,b.kind,b.amount,b.status,b.hold_until,b.expires_on,b.receipt_path,b.pay_method)}
export async function trainingPayment(db,bucket,session,input){
 const owner=session.account.id,{bookingId,action}=input;if(!uuid(bookingId)||!['cancel','submit','approve','reject'].includes(action))fail('INVALID_TRAINING_PAYMENT',400);
 const b=await db.prepare('SELECT * FROM academy_training_bookings WHERE id=?').bind(bookingId).first();
 const review=action==='approve'||action==='reject';
 if(!b||(!review&&b.member_id!==owner))fail('NOT_FOUND',404);
 const program=review?await db.prepare('SELECT academy_id FROM academy_training_programs WHERE id=?').bind(b.program_id).first():null;
 if(review){if(!program)fail('NOT_FOUND',404);try{await requireAcademyPermission(db,session,program.academy_id,'finance')}catch{fail('NOT_FOUND',404);}}
 const amount=piastres(b.amount),now=new Date().toISOString();
 if(action==='cancel'){
  if(b.status==='cancelled')return {ok:true};if(b.status!=='awaiting_payment'||b.receipt_path)fail('TRAINING_PAYMENT_RECONCILIATION_REQUIRED');
  try{await db.batch([guard(db,session),paymentGuard(db,b),noCard(db,b),db.prepare("UPDATE academy_training_bookings SET status='cancelled' WHERE id=?").bind(b.id)])}catch{fail('TRAINING_PAYMENT_CONFLICT')}return {ok:true};
 }
 if(action==='submit'){
  const method=input.method,key=input.receiptKey;if(!['instapay','e_wallet'].includes(method)||!clean(key,500)||input.expectedAmountPiastres!==amount||amount<=0)fail('INVALID_TRAINING_PAYMENT',400);
  if(b.status==='submitted'&&b.receipt_path===key&&b.pay_method===method)return {ok:true};
  if(b.status!=='awaiting_payment'||b.receipt_path||Date.parse(b.hold_until)<=Date.now()||b.expires_on<=dateNow())fail('TRAINING_RESERVATION_EXPIRED');
  const meta=await proof(db,bucket,b,key);
  try{await db.batch([guard(db,session),paymentGuard(db,b),noCard(db,b),proofGuard(db,b,key,meta),
   assert(db,"SELECT CASE WHEN julianday(?)>julianday('now') THEN 1 ELSE 0 END",b.hold_until),
   assert(db,"SELECT CASE WHEN count(*)=0 THEN 1 ELSE 0 END FROM academy_training_bookings WHERE receipt_path IN (?,?) AND id<>?",key,key.replace(/^game-fee-receipts\//,''),b.id),
   db.prepare('INSERT INTO playza_runtime_receipt_claims(object_key,participant_id,user_id) VALUES(?,?,?)').bind(key,b.id,owner),
   db.prepare("INSERT INTO playza_native_training_payments(booking_id,user_id,receipt_key,receipt_sha256,method,amount_piastres,status,created_at) VALUES(?,?,?,?,?,?,'pending',?)").bind(b.id,owner,key,meta.sha256,method,amount,now),
   db.prepare("UPDATE academy_training_bookings SET status='submitted',pay_method=?,receipt_path=? WHERE id=?").bind(method,key,b.id)
  ])}catch{fail('TRAINING_PAYMENT_CONFLICT')}return {ok:true};
 }
 const note=clean(input.note,1000),reference=clean(input.paymentReference,200);
 if(action==='approve'&&(!reference||input.expectedAmountPiastres!==amount||amount<=0)||action==='reject'&&!note)fail('REVIEW_DETAILS_REQUIRED',400);
 const status=action==='approve'?'approved':'rejected',prior=await db.prepare('SELECT * FROM playza_native_training_payments WHERE booking_id=?').bind(b.id).first();
 if(b.status===status&&prior?.status===status&&prior.reviewer_id===owner&&(action==='reject'?prior.review_reason===note:prior.payment_reference===reference))return {ok:true};
 if(b.status!=='submitted'||!b.receipt_path||!['instapay','e_wallet'].includes(b.pay_method))fail('TRAINING_PAYMENT_RECONCILIATION_REQUIRED');
 const meta=await proof(db,bucket,b,b.receipt_path);
 if(prior&&(prior.status!=='pending'||prior.receipt_sha256!==meta.sha256||prior.receipt_key!==b.receipt_path||prior.user_id!==b.member_id||prior.amount_piastres!==amount||prior.method!==b.pay_method))fail('TRAINING_PAYMENT_RECONCILIATION_REQUIRED');
 const commands=[academyPermissionGuard(db,session,program.academy_id,"finance"),
 assert(db,"SELECT count(*) FROM academy_training_programs WHERE id=? AND academy_id=?",b.program_id,program.academy_id),paymentGuard(db,b),noCard(db,b),proofGuard(db,b,b.receipt_path,meta),
 assert(db,'SELECT count(*) FROM playza_runtime_receipt_claims WHERE object_key=? AND participant_id=? AND user_id=?',b.receipt_path,b.id,b.member_id),
 assert(db,"SELECT CASE WHEN count(*)=0 THEN 1 ELSE 0 END FROM playza_runtime_receipt_claims c JOIN playza_runtime_receipt_hashes h ON h.object_key=c.object_key WHERE h.sha256=? AND (c.participant_id<>? OR c.user_id<>? OR c.object_key<>?)",meta.sha256,b.id,b.member_id,b.receipt_path)];
 if(!prior)commands.push(db.prepare("INSERT INTO playza_native_training_payments(booking_id,user_id,receipt_key,receipt_sha256,method,amount_piastres,status,created_at) VALUES(?,?,?,?,?,?,'pending',?)").bind(b.id,b.member_id,b.receipt_path,meta.sha256,b.pay_method,amount,b.created_at??now));
 commands.push(db.prepare('UPDATE playza_native_training_payments SET status=?,reviewed_at=?,reviewer_id=?,payment_reference=?,review_reason=? WHERE booking_id=?').bind(status,now,owner,action==='approve'?reference:null,note||null,b.id),
 db.prepare('UPDATE academy_training_bookings SET status=?,review_note=?,reviewed_by=?,reviewed_at=? WHERE id=?').bind(status,note||null,owner,now,b.id),
 ...(action==='approve'?[assert(db,"SELECT count(*) FROM academy_member_ledger WHERE academy_id=? AND member_id=? AND booking_id=? AND kind='payment' AND round(amount*100)=?",program.academy_id,b.member_id,b.id,amount)]:[]),
 db.prepare("INSERT INTO notifications(id,recipient_id,type,title,body,link,is_read,created_at) VALUES(?,?,'training_payment',?,?,'/academy-bookings',0,?)").bind(crypto.randomUUID(),b.member_id,action==='approve'?'Training booking approved':'Training payment rejected',action==='approve'?'Your training reservation is confirmed.':note,now));
 try{await db.batch(commands)}catch{fail('TRAINING_REVIEW_CONFLICT')}return {ok:true};
}
export async function rateTraining(db,session,input){
 const owner=session.account.id,{bookingId,rating}=input;if(!uuid(bookingId)||!Number.isInteger(rating)||rating<1||rating>5)fail('INVALID_RATING',400);
 const b=await db.prepare("SELECT program_id FROM academy_training_bookings WHERE id=? AND member_id=? AND status='approved'").bind(bookingId,owner).first();if(!b)fail('NOT_FOUND',404);
 const {results}=await db.prepare('SELECT session_date,starts_at,ends_at FROM academy_training_booking_sessions WHERE booking_id=? ORDER BY session_date,starts_at').bind(bookingId).all();
 const done=results.find(s=>{try{return cairoStart(s.session_date,s.ends_at)<Date.now()}catch{return false}});if(!done)fail('TRAINING_SESSION_NOT_ENDED');
 try{await db.batch([guard(db,session),
  assert(db,"SELECT count(*) FROM academy_training_bookings b JOIN academy_training_booking_sessions s ON s.booking_id=b.id WHERE b.id=? AND b.member_id=? AND b.program_id=? AND b.status='approved' AND s.session_date=? AND s.starts_at=? AND s.ends_at=?",bookingId,owner,b.program_id,done.session_date,done.starts_at,done.ends_at),
  db.prepare('UPDATE training_ratings SET rating=? WHERE program_id=? AND member_id=?').bind(rating,b.program_id,owner),
  db.prepare('INSERT INTO training_ratings(program_id,member_id,rating) SELECT ?,?,? WHERE NOT EXISTS(SELECT 1 FROM training_ratings WHERE program_id=? AND member_id=?)').bind(b.program_id,owner,rating,b.program_id,owner)
 ])}catch{fail('TRAINING_RATING_CONFLICT')}return {ok:true};
}
export async function trainingReceipt(db,bucket,session,input){
 if(!uuid(input.bookingId))fail('NOT_FOUND',404);
 const b=await db.prepare('SELECT b.*,p.academy_id FROM academy_training_bookings b JOIN academy_training_programs p ON p.id=b.program_id WHERE b.id=?').bind(input.bookingId).first();
 if(!b||!b.receipt_path)fail('NOT_FOUND',404);
 if(b.member_id!==session.account.id){try{await requireAcademyPermission(db,session,b.academy_id,'finance')}catch{fail('NOT_FOUND',404)}}
 const meta=await proof(db,bucket,b,b.receipt_path),claimed=await db.prepare('SELECT 1 ok FROM playza_runtime_receipt_claims WHERE object_key=? AND participant_id=? AND user_id=?').bind(b.receipt_path,b.id,b.member_id).first();if(!claimed)fail('NOT_FOUND',404);
 const object=await bucket.get(b.receipt_path);if(!object)fail('NOT_FOUND',404);
 const bytes=typeof object.arrayBuffer==='function'?new Uint8Array(await object.arrayBuffer()):object.body instanceof Uint8Array?object.body:null;
 if(!bytes||await sha256(bytes)!==meta.sha256)fail('RECEIPT_RECONCILIATION_REQUIRED');
 return new Response(bytes,{headers:{'content-type':meta.content_type,'cache-control':'private, no-store','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'",'referrer-policy':'no-referrer','content-disposition':'inline'}});
}
