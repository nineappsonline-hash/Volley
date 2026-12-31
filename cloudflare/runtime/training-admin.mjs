import {ApiError,uuid,sha256,isPlatformAdmin} from './security.mjs';
import {piastres} from './games.mjs';
import {academyPermissionGuard,requireAcademyPermission} from './academy-permissions.mjs';
const fail=(code,status=409)=>{throw new ApiError(status,code)};
const assert=(db,sql,...args)=>db.prepare('INSERT OR REPLACE INTO playza_runtime_assert(id,ok) VALUES(1,('+sql+'))').bind(...args);
const clean=(v,n)=>typeof v==='string'&&v.trim().length<=n?v.trim():'';
const time=t=>typeof t==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(t);
function youtube(raw){
 try{const u=new URL(raw);if(u.protocol!=='https:'||u.username||u.password||u.port)return null;const id=u.hostname==='youtu.be'?u.pathname.slice(1):['youtube.com','www.youtube.com'].includes(u.hostname)?u.searchParams.get('v')??(u.pathname.startsWith('/embed/')?u.pathname.slice(7):null):null;return id&&/^[\w-]{11}$/.test(id)?'https://www.youtube.com/watch?v='+id:null}catch{return null}
}
function schedule(raw){
 if(!Array.isArray(raw)||raw.length<1||raw.length>14)fail('INVALID_TRAINING_SCHEDULE',400);
 const out=raw.map(s=>{if(!s||!Number.isInteger(s.weekday)||s.weekday<0||s.weekday>6||!time(s.start)||!time(s.end)||s.start>=s.end)fail('INVALID_TRAINING_SCHEDULE',400);return {weekday:s.weekday,start:s.start,end:s.end}});
 for(let i=0;i<out.length;i++)for(let j=i+1;j<out.length;j++)if(out[i].weekday===out[j].weekday&&out[i].start<out[j].end&&out[j].start<out[i].end)fail('OVERLAPPING_TRAINING_SCHEDULE',400);
 return JSON.stringify(out.sort((a,b)=>a.weekday-b.weekday||a.start.localeCompare(b.start)));
}
function mediaList(raw){
 if(!Array.isArray(raw)||raw.length>12)fail('INVALID_TRAINING_MEDIA',400);
 return raw.map(m=>{if(m?.kind==='youtube'){const url=youtube(m.url);if(url)return {kind:'youtube',url}}else if(['image','video'].includes(m?.kind)&&typeof m.url==='string'&&/^\/api\/cloudflare\/training-media\?id=[a-f0-9-]{36}$/.test(m.url)){const mediaId=m.url.slice(-36);if(uuid(mediaId))return {kind:m.kind,url:m.url,mediaId}}fail('INVALID_TRAINING_MEDIA',400)});
}
export async function saveTrainingProgram(db,session,input){
 const details=input.details,programId=input.programId??null,uid=session.account.id;
 if(!details||typeof details!=='object'||Array.isArray(details)||(programId!==null&&!uuid(programId)))fail('INVALID_TRAINING_PROGRAM',400);
 if(!programId&&!uuid(input.requestId))fail('INVALID_REQUEST_ID',400);
 const old=programId?await db.prepare('SELECT p.*,s.name sport FROM academy_training_programs p JOIN sports s ON s.id=p.sport_id WHERE p.id=?').bind(programId).first():null;
 if(programId&&!old)fail('NOT_FOUND',404);
 const academy=old?.academy_id??details.academy_id;
 await requireAcademyPermission(db,session,academy,'training');
 if(Object.keys(details).length===1&&typeof details.active==='boolean'&&old){
  try{await db.batch([academyPermissionGuard(db,session,academy,'training'),assert(db,'SELECT count(*) FROM academy_training_programs WHERE id=? AND academy_id=?',programId,academy),db.prepare('UPDATE academy_training_programs SET active=? WHERE id=?').bind(Number(details.active),programId)])}catch{fail('TRAINING_PROGRAM_CONFLICT')}return {id:programId};
 }
 const name=clean(details.name,100),sport=clean(details.sport,100),v=details.venue_id,branch=details.branch_id??null,gender=details.gender??'mixed',min=details.min_age??null,max=details.max_age??null,monthly=details.monthly_sessions,capacity=details.capacity;
 if(!name||!sport||!uuid(v)||!uuid(details.academy_id)||details.academy_id!==academy||branch!==null&&!uuid(branch)||!Number.isInteger(monthly)||monthly<1||monthly>30||!Number.isInteger(capacity)||capacity<1||capacity>500||!['mixed','male','female'].includes(gender)||![min,max].every(x=>x===null||Number.isInteger(x)&&x>=0&&x<=100)||min!==null&&max!==null&&min>max)fail('INVALID_TRAINING_PROGRAM',400);
 const monthlyPrice=piastres(details.monthly_price),trialPrice=piastres(details.trial_price);
 if(monthlyPrice>1000000000||trialPrice>1000000000)fail('INVALID_TRAINING_PRICE',400);
 const slots=schedule(details.schedule),media=mediaList(details.media??[]);
 const venue=await db.prepare('SELECT id,academy_id,approval_status FROM venues WHERE id=?').bind(v).first();
 if(!venue||venue.approval_status!=='approved'||!isPlatformAdmin(session.account)&&venue.academy_id&&venue.academy_id!==academy)fail('VENUE_UNAVAILABLE');
 const mediaChecks=media.filter(m=>m.mediaId).map(m=>assert(db,'SELECT count(*) FROM playza_native_training_media WHERE id=? AND academy_id=? AND kind=?',m.mediaId,academy,m.kind));
 const mediaJSON=JSON.stringify(media.map(({mediaId,...m})=>m));
 const inputHash=await sha256(JSON.stringify({academy,v,branch,name,sport,gender,min,max,monthly,capacity,monthlyPrice,trialPrice,slots,mediaJSON}));
 const replay=async()=>{if(programId)return null;const prior=await db.prepare('SELECT program_id,input_hash FROM playza_native_training_program_requests WHERE user_id=? AND request_id=?').bind(uid,input.requestId).first();if(prior&&prior.input_hash!==inputHash)fail('REQUEST_ID_REUSED');return prior?{id:prior.program_id}:null};
 const existingRequest=await replay();if(existingRequest)return existingRequest;
 const commands=[academyPermissionGuard(db,session,academy,'training'),assert(db,'SELECT count(*) FROM academies WHERE id=?',academy),assert(db,'SELECT count(*) FROM venues WHERE id=? AND approval_status=? AND academy_id IS ?',v,venue.approval_status,venue.academy_id),...mediaChecks];
 if(branch)commands.push(assert(db,'SELECT count(*) FROM academy_branches WHERE id=? AND academy_id=?',branch,academy));
 if(old){
  const booked=(await db.prepare('SELECT count(*) n FROM academy_training_bookings WHERE program_id=?').bind(old.id).first()).n;
  const unchanged=old.venue_id===v&&old.sport===sport&&old.monthly_sessions===monthly&&piastres(old.monthly_price)===monthlyPrice&&piastres(old.trial_price)===trialPrice&&old.capacity===capacity&&schedule(JSON.parse(old.schedule))===slots&&old.min_age===min&&old.max_age===max&&old.gender===gender&&(old.branch_id??null)===branch;
  const fields=['academy_id','venue_id','sport_id','monthly_sessions','monthly_price','trial_price','capacity','schedule','min_age','max_age','gender','branch_id'];
  commands.push(assert(db,'SELECT count(*) FROM academy_training_programs WHERE id=? AND '+fields.map(k=>k+' IS ?').join(' AND '),old.id,...fields.map(k=>old[k])));
  if(booked){
   if(!unchanged)fail('TRAINING_PROGRAM_HAS_BOOKINGS');
   commands.push(db.prepare('UPDATE academy_training_programs SET name=?,media=? WHERE id=?').bind(name,mediaJSON,old.id));
  }else{
   commands.push(assert(db,'SELECT CASE WHEN count(*)=0 THEN 1 ELSE 0 END FROM academy_training_bookings WHERE program_id=?',old.id));
  }
  if(booked){try{await db.batch(commands)}catch{fail('TRAINING_PROGRAM_CONFLICT')}return {id:old.id};}
 }
 const found=await db.prepare('SELECT id FROM sports WHERE academy_id=? AND lower(name)=lower(?) LIMIT 1').bind(academy,sport).first();
 const sid=found?.id??crypto.randomUUID(),id=old?.id??crypto.randomUUID(),created=new Date().toISOString();
 if(found)commands.push(assert(db,'SELECT count(*) FROM sports WHERE id=? AND academy_id=? AND lower(name)=lower(?)',sid,academy,sport));
 else commands.push(assert(db,'SELECT CASE WHEN count(*)=0 THEN 1 ELSE 0 END FROM sports WHERE academy_id=? AND lower(name)=lower(?)',academy,sport),db.prepare('INSERT INTO sports(id,academy_id,name,created_at) VALUES(?,?,?,?)').bind(sid,academy,sport,created));
 if(old)commands.push(db.prepare('UPDATE academy_training_programs SET sport_id=?,venue_id=?,name=?,monthly_sessions=?,monthly_price=?,trial_price=?,capacity=?,schedule=?,min_age=?,max_age=?,gender=?,media=?,branch_id=? WHERE id=?').bind(sid,v,name,monthly,monthlyPrice/100,trialPrice/100,capacity,slots,min,max,gender,mediaJSON,branch,id));
 else commands.push(db.prepare('INSERT INTO academy_training_programs(id,academy_id,sport_id,venue_id,name,monthly_sessions,monthly_price,trial_price,capacity,schedule,active,created_at,min_age,max_age,gender,media,branch_id) VALUES(?,?,?,?,?,?,?,?,?,?,1,?,?,?,?,?,?)').bind(id,academy,sid,v,name,monthly,monthlyPrice/100,trialPrice/100,capacity,slots,created,min,max,gender,mediaJSON,branch));
 if(!old)commands.push(db.prepare('INSERT INTO playza_native_training_program_requests(user_id,request_id,program_id,input_hash) VALUES(?,?,?,?)').bind(uid,input.requestId,id,inputHash));
 try{await db.batch(commands)}catch{const prior=await replay();if(prior)return prior;fail('TRAINING_PROGRAM_CONFLICT')}return {id};
}
