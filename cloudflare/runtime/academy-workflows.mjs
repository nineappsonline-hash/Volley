import {ApiError,uuid,sha256} from './security.mjs';
import {requireAcademyPermission,academyPermissionGuard} from './academy-permissions.mjs';
import {trainingCatalog} from './training-catalog.mjs';
import {slotGuard} from './training-booking.mjs';
import {cairoStart} from './games.mjs';
const fail=(code,status=409)=>{throw new ApiError(status,code)};
const check=(db,sql,...args)=>db.prepare('INSERT OR REPLACE INTO playza_runtime_assert(id,ok) VALUES(1,('+sql+'))').bind(...args);
const rows=async(db,sql,...args)=>(await db.prepare(sql).bind(...args).all()).results;
const day=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Cairo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const validDate=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
const time=x=>typeof x==='string'&&/^([01]\d|2[0-3]):[0-5]\d(?::00(?:\.0+)?)?$/.test(x)?x.slice(0,5)+':00':null;
const audit=(db,s,aid,action,id,details,now)=>db.prepare('INSERT INTO academy_audit_log(academy_id,actor_id,action,entity_id,details,created_at) VALUES(?,?,?,?,?,?)').bind(aid,s.account.id,action,id,JSON.stringify(details),now);
async function replay(db,s,aid,id,kind,hash){
 const r=await db.prepare('SELECT * FROM playza_native_academy_workflow_requests WHERE request_id=?').bind(id).first();if(!r)return null;
 if(r.academy_id!==aid||r.actor_id!==s.account.id||r.kind!==kind||r.input_hash!==hash)fail('REQUEST_ID_REUSED');
 return JSON.parse(r.result);
}
const record=(db,s,aid,id,kind,hash,result,now)=>db.prepare('INSERT INTO playza_native_academy_workflow_requests VALUES(?,?,?,?,?,?,?)').bind(id,aid,s.account.id,kind,hash,JSON.stringify(result),now);
const active="(b.status IN ('approved','submitted') OR (b.status='awaiting_payment' AND julianday(b.hold_until)>julianday('now')))";
const min=t=>Number(t.slice(0,2))*60+Number(t.slice(3,5));
const mins=col=>"CAST(substr("+col+",1,2) AS INTEGER)*60+CAST(substr("+col+",4,2) AS INTEGER)";
const noOverlap=`SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM academy_training_booking_sessions x JOIN academy_training_bookings b ON b.id=x.booking_id WHERE b.member_id=? AND ${active} AND x.session_date=? AND NOT (x.booking_id=? AND x.session_date=? AND substr(x.starts_at,1,5)=?) AND ((${mins('x.starts_at')})<? AND ?<(${mins('x.ends_at')}))) THEN 1 ELSE 0 END`;
export async function academyWorkflows(db,s,input,aid){
 const now=new Date().toISOString(),id=input.requestId;
 if(input.action==='reschedule-booking'){
  const booking=input.bookingId,oldDate=input.oldDate,oldTime=time(input.oldTime),date=input.date,start=time(input.time),reason=typeof input.reason==='string'?input.reason.trim():'';
  if(!uuid(id)||!uuid(booking)||!validDate(oldDate)||!validDate(date)||!oldTime||!start||!reason||reason.length>1000||oldDate===date&&oldTime===start)fail('INVALID_RESCHEDULE',400);
  await requireAcademyPermission(db,s,aid,'bookings');
  const hash=await sha256(JSON.stringify({booking,oldDate,oldTime,date,start,reason})),prior=()=>replay(db,s,aid,id,'reschedule',hash);
  const done=await prior();if(done)return {...done,replayed:true};
  const b=await db.prepare("SELECT b.*,p.academy_id,p.branch_id FROM academy_training_bookings b JOIN academy_training_programs p ON p.id=b.program_id WHERE b.id=? AND p.academy_id=? AND b.status='approved'").bind(booking,aid).first();if(!b)fail('CONFIRMED_BOOKING_REQUIRED',403);
  if(date<b.registered_on||date<day()||!validDate(b.expires_on)||date>=b.expires_on||cairoStart(date,start)<=Date.now())fail('SLOT_OUTSIDE_BOOKING_TERM');
  const old=await db.prepare('SELECT * FROM academy_training_booking_sessions WHERE booking_id=? AND session_date=? AND substr(starts_at,1,5)=?').bind(booking,oldDate,oldTime.slice(0,5)).first();
  if(!old||old.program_id!==b.program_id)fail('UNUSED_SESSION_REQUIRED');
  const oldPresence=await db.prepare('SELECT 1 n FROM academy_booking_checkins WHERE booking_id=? AND session_date=? AND substr(starts_at,1,5)=? AND is_present=1').bind(booking,oldDate,oldTime.slice(0,5)).first();if(oldPresence)fail('UNUSED_SESSION_REQUIRED');
  const p=(await trainingCatalog(db,{id:b.program_id,academyId:aid},Date.now(),true,true)).rows[0],slot=p?.slots.find(x=>x.session_date===date&&x.starts_at===start&&x.seats_left>0&&x.court);
  if(!p||!p.active||!slot)fail('TRAINING_CAPACITY_CHANGED');
  const settings=['academy_id','venue_id','branch_id','capacity','active'];
  const result={ok:true,bookingId:booking,session:{session_date:date,starts_at:start,ends_at:slot.ends_at,court_number:slot.court}};
  const overlapArgs=[b.member_id,date,booking,oldDate,oldTime.slice(0,5),min(slot.ends_at),min(start)];
  try{await db.batch([academyPermissionGuard(db,s,aid,'bookings'),
    check(db,'SELECT count(*) FROM academy_training_programs WHERE id=? AND schedule IS ? AND '+settings.map(k=>k+' IS ?').join(' AND '),p.id,p.rawSchedule,...settings.map(k=>k==='active'?Number(p[k]):p[k])),
    check(db,'SELECT count(*) FROM venues WHERE id=? AND approval_status=\'approved\' AND '+Object.keys(p.venueGuard).map(k=>k+' IS ?').join(' AND '),p.venue_id,...Object.values(p.venueGuard)),
    check(db,"SELECT count(*) FROM academy_training_bookings WHERE id=? AND program_id=? AND member_id=? AND status='approved' AND registered_on IS ? AND expires_on IS ? AND details IS ?",booking,p.id,b.member_id,b.registered_on,b.expires_on,b.details),
    check(db,'SELECT count(*) FROM academy_training_booking_sessions WHERE booking_id=? AND program_id=? AND session_date=? AND starts_at=? AND ends_at=? AND court_number IS ?',booking,p.id,oldDate,old.starts_at,old.ends_at,old.court_number),
    check(db,'SELECT CASE WHEN count(*)=0 THEN 1 ELSE 0 END FROM academy_booking_checkins WHERE booking_id=? AND session_date=? AND substr(starts_at,1,5)=? AND is_present=1',booking,oldDate,oldTime.slice(0,5)),
    check(db,'SELECT CASE WHEN count(*)=0 THEN 1 ELSE 0 END FROM academy_training_booking_sessions WHERE booking_id=? AND session_date=? AND substr(starts_at,1,5)=?',booking,date,start.slice(0,5)),
    check(db,noOverlap,...overlapArgs),
    check(db,"SELECT CASE WHEN julianday(?)>julianday('now') THEN 1 ELSE 0 END",new Date(cairoStart(date,start)).toISOString()),
    // Remove the exact old slot inside the transaction before rechecking target court and capacity. A failed assertion rolls everything back.
    db.prepare('DELETE FROM academy_training_booking_sessions WHERE booking_id=? AND session_date=? AND starts_at=?').bind(booking,oldDate,old.starts_at),
    slotGuard(db,p,slot),
    db.prepare('INSERT INTO academy_training_booking_sessions(booking_id,program_id,session_date,starts_at,ends_at,court_number) VALUES(?,?,?,?,?,?)').bind(booking,p.id,date,start,slot.ends_at,slot.court),
    db.prepare('DELETE FROM academy_booking_checkins WHERE booking_id=? AND session_date=? AND substr(starts_at,1,5)=?').bind(booking,oldDate,oldTime.slice(0,5)),
    db.prepare("UPDATE academy_training_bookings SET details=json_set(details,'$.sessions',json((SELECT json_group_array(json_object('session_date',session_date,'starts_at',starts_at,'ends_at',ends_at)) FROM (SELECT session_date,starts_at,ends_at FROM academy_training_booking_sessions WHERE booking_id=? ORDER BY session_date,starts_at)))) WHERE id=?").bind(booking,booking),
    db.prepare("INSERT INTO academy_member_ledger(id,academy_id,member_id,booking_id,branch_id,kind,amount,sessions,reason,actor_id,request_id,created_at) VALUES(?,?,?,?,?,'reschedule',0,0,?,?,?,?)").bind(crypto.randomUUID(),aid,b.member_id,booking,p.branch_id,reason,s.account.id,id,now),
    record(db,s,aid,id,'reschedule',hash,result,now),
    audit(db,s,aid,'booking_reschedule',booking,{from_date:oldDate,from_time:oldTime,to_date:date,to_time:start},now)
  ])}catch{const prev=await prior();if(prev)return {...prev,replayed:true};fail('RESCHEDULE_CONFLICT')}
  return result;
 }
 if(input.action!=='import-roster')fail('INVALID_ACTION',400);
 const data=input.rows,commit=input.commit;
 if(!Array.isArray(data)||data.length<1||data.length>500||typeof commit!=='boolean'||commit&&!uuid(id))fail('INVALID_ROSTER_IMPORT',400);
 await requireAcademyPermission(db,s,aid,'members');
 const hash=await sha256(JSON.stringify(data)),prior=()=>replay(db,s,aid,id,'roster',hash);
 if(commit){const prev=await prior();if(prev)return prev;}
 const branchRows=await rows(db,'SELECT id,name FROM academy_branches WHERE academy_id=?',aid),branches=new Map();
 for(const r of branchRows){const key=r.name.trim().toLowerCase(),list=branches.get(key)??[];list.push(r);branches.set(key,list);}
 const existing=await rows(db,"SELECT p.email,p.phone,d.contact_email FROM profiles p LEFT JOIN academy_member_details d ON d.member_id=p.id AND d.academy_id=p.academy_id WHERE p.academy_id=? AND p.role='member' LIMIT 5001",aid);
 if(existing.length>5000)fail('WORKSPACE_PAGINATION_REQUIRED');
 const knownEmails=new Set(existing.flatMap(r=>[r.email,r.contact_email]).filter(Boolean).map(v=>v.toLowerCase())),knownPhones=new Set(existing.map(r=>r.phone).filter(Boolean));
 const seen=new Set(),phones=new Set(),planned=[],output=[];
 for(let i=0;i<data.length;i++){
  const r=data[i],field=k=>typeof r?.[k]==='string'?r[k].trim():r?.[k]==null?'':null;
  const name=field('name'),mail=field('email'),email=mail?.toLowerCase()||null,phone=field('phone'),branchName=field('branch');let message=null,branch=null,uid=null;
  if(!r||typeof r!=='object'||Array.isArray(r)||!name||name.length>120||mail===null||phone===null||branchName===null||phone.length>50||branchName.length>150||(email&&(email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))))message='Invalid name, email or phone';
  else if(email&&seen.has(email))message='Duplicate email in this file';
  else {if(email)seen.add(email);if(phone&&phones.has(phone))message='Duplicate phone in this file';else {if(phone)phones.add(phone);if(branchName){const list=branches.get(branchName.toLowerCase());if(list?.length!==1)message='Unknown or ambiguous branch name';else branch=list[0];}
   if(!message&&(email&&knownEmails.has(email)||phone&&knownPhones.has(phone)))message='Existing academy member; skipped';
  }}
  if(!message&&commit){uid=crypto.randomUUID();planned.push({id:uid,name,email,phone:phone||null,branch_id:branch?.id??null,branch_name:branch?.name??null,username:'r_'+uid.replaceAll('-','').slice(0,20)});}
  output.push({row:i+2,name:name?.slice(0,120)??null,email:email?.slice(0,254)??null,status:message?'error':commit?'imported':'ready',message,member_id:uid});
 }
 const result={rows:output,committed:commit};
 if(!commit)return result;
 if(existing.length+planned.length>5000)fail('WORKSPACE_PAGINATION_REQUIRED');
 const encoded=JSON.stringify(planned);
 // The batch is atomic, including the dedupe/branch recheck. Contact-only records never create an auth account.
 try{await db.batch([academyPermissionGuard(db,s,aid,'members'),
  check(db,"SELECT CASE WHEN (SELECT count(*) FROM profiles WHERE academy_id=? AND role='member')+?<=5000 THEN 1 ELSE 0 END",aid,planned.length),
  check(db,`SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM json_each(?) j WHERE (json_extract(j.value,'$.branch_id') IS NOT NULL AND NOT EXISTS(SELECT 1 FROM academy_branches b WHERE b.id=json_extract(j.value,'$.branch_id') AND b.academy_id=? AND b.name=json_extract(j.value,'$.branch_name'))) OR EXISTS(SELECT 1 FROM profiles p LEFT JOIN academy_member_details d ON d.member_id=p.id AND d.academy_id=p.academy_id WHERE p.academy_id=? AND p.role='member' AND ((json_extract(j.value,'$.email') IS NOT NULL AND (lower(p.email)=json_extract(j.value,'$.email') OR lower(d.contact_email)=json_extract(j.value,'$.email'))) OR (json_extract(j.value,'$.phone') IS NOT NULL AND p.phone=json_extract(j.value,'$.phone'))))) THEN 1 ELSE 0 END`,encoded,aid,aid),
  db.prepare(`INSERT INTO profiles(id,academy_id,role,name,username,email,phone,is_active,subscription_sessions,sessions_attended,branch_id,join_date,created_at,community_visible,notify_game_alerts) SELECT json_extract(value,'$.id'),?,'member',json_extract(value,'$.name'),json_extract(value,'$.username'),NULL,json_extract(value,'$.phone'),1,0,0,json_extract(value,'$.branch_id'),?,?,0,0 FROM json_each(?)`).bind(aid,day(),now,encoded),
  db.prepare(`INSERT INTO academy_member_details(member_id,academy_id,contact_email,consent_status,updated_by,updated_at) SELECT json_extract(value,'$.id'),?,json_extract(value,'$.email'),'not_recorded',?,? FROM json_each(?)`).bind(aid,s.account.id,now,encoded),
  db.prepare('INSERT INTO academy_import_batches(id,academy_id,actor_id,result,created_at) VALUES(?,?,?,?,?)').bind(id,aid,s.account.id,JSON.stringify(result),now),
  record(db,s,aid,id,'roster',hash,result,now),audit(db,s,aid,'roster_import',id,{rows:output.length,imported:planned.length},now)
 ])}catch{const prev=await prior();if(prev)return prev;fail('ROSTER_IMPORT_CONFLICT')}
 return result;
}
