import {adminApprovalCounts} from './admin-approval-counts.mjs';
import {academyRegistrationAdmin} from './academy-registration.mjs';
import {ApiError,isPlatformAdmin,uuid} from './security.mjs';
import {presentAcademyMedia} from './public-media.mjs';
const fail=(code,status=400)=>{throw new ApiError(status,code)};
const guard=(db,s)=>db.prepare("INSERT OR REPLACE INTO playza_runtime_assert(id,ok) SELECT 1,count(*) FROM playza_runtime_sessions s JOIN _playza_auth_users u ON u.id=s.user_id WHERE s.user_id=? AND s.token_hash=? AND s.revoked_at IS NULL AND json_extract(u.record_json,'$.deleted_at') IS NULL AND json_extract(u.record_json,'$.email_confirmed_at') IS NOT NULL AND lower(json_extract(u.record_json,'$.email'))=? AND (json_extract(u.record_json,'$.banned_until') IS NULL OR julianday(json_extract(u.record_json,'$.banned_until'))<=julianday('now')) AND coalesce(json_extract(u.record_json,'$.is_anonymous'),0)=0").bind(s.account.id,s.hash,s.account.email.toLowerCase());
const check=(db,sql,...a)=>db.prepare('INSERT OR REPLACE INTO playza_runtime_assert(id,ok) VALUES(1,('+sql+'))').bind(...a);
export async function adminManagement(db,bucket,s,input){
 if(!isPlatformAdmin(s.account))fail('ADMIN_REQUIRED',403);
 if(['academy-registrations','review-academy-registration','academy-venue-pool','create-academy'].includes(input.action))return academyRegistrationAdmin(db,bucket,s,input);
 if(input.action==='approval-counts')return adminApprovalCounts(db,s);
 if(input.action==='academies'){
  const {results}=await db.prepare("SELECT id,name,slug,description,address,country,governorate,area,lat,lng,cover_url,logo_url,is_public,is_trial,trial_ends_at,trial_extended_at,session_booking_enabled,platform_fee_percent,plan,monthly_sessions,monthly_price,tryout_price,created_at FROM academies ORDER BY created_at DESC,id LIMIT 1001").all();if(results.length>1000)fail('ADMIN_PAGINATION_REQUIRED',409);
  const cache=new Map();
  return {rows:await Promise.all(results.map(async x=>({...await presentAcademyMedia(x,db,bucket,cache),is_trial:!!x.is_trial,is_public:!!x.is_public,session_booking_enabled:!!x.session_booking_enabled,calendar_token:null,invite_code:''})))};
 }
 if(input.action==='messages'){
  const limit=Number(input.limit??200);if(!Number.isInteger(limit)||limit<1||limit>500)fail('INVALID_LIMIT');
  const {results}=await db.prepare('SELECT id,name,phone,email,message,is_read,created_at FROM contact_messages ORDER BY created_at DESC,id LIMIT ?').bind(limit).all();return {rows:results.map(m=>({...m,is_read:!!m.is_read}))};
 }
 if(input.action==='unread-messages'){return {count:(await db.prepare('SELECT count(*) n FROM contact_messages WHERE coalesce(is_read,0)=0').first()).n};}
 if(input.action==='mark-messages'){
  const ids=input.ids;if(ids!=null&&(!Array.isArray(ids)||ids.length<1||ids.length>500||ids.some(x=>!uuid(x))))fail('INVALID_MESSAGES');
  try{await db.batch([guard(db,s),ids?db.prepare('UPDATE contact_messages SET is_read=1 WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(ids)):db.prepare('UPDATE contact_messages SET is_read=1 WHERE coalesce(is_read,0)=0')]);}catch{fail('ADMIN_CONFLICT',409)}return {ok:true};
 }
 if(!['set-plan','extend-trial','convert-paid'].includes(input.action)||!uuid(input.academyId))fail('INVALID_ADMIN_ACTION');
 const id=input.academyId,now=new Date().toISOString();
 const a=await db.prepare('SELECT plan,is_trial,trial_ends_at,trial_extended_at FROM academies WHERE id=?').bind(id).first();if(!a)fail('NOT_FOUND',404);
 let update,details;
 if(input.action==='set-plan'){
  if(!['starter','plus','elite'].includes(input.plan))fail('INVALID_PLAN');
  update=db.prepare('UPDATE academies SET plan=? WHERE id=?').bind(input.plan,id);details={from:a.plan,to:input.plan};
 }else if(input.action==='extend-trial'){
  if(!Number.isInteger(input.days)||input.days<1||input.days>365||!a.is_trial)fail('INVALID_TRIAL');
  const end=new Date(Date.now()+input.days*86400000).toISOString();update=db.prepare('UPDATE academies SET trial_ends_at=?,trial_extended_at=? WHERE id=?').bind(end,now,id);details={from:a.trial_ends_at,to:end};
 }else{update=db.prepare('UPDATE academies SET is_trial=0,trial_ends_at=NULL WHERE id=?').bind(id);details={from:!!a.is_trial,to:false};}
 try{await db.batch([guard(db,s),check(db,'SELECT count(*) FROM academies WHERE id=? AND plan IS ? AND is_trial IS ? AND trial_ends_at IS ? AND trial_extended_at IS ?',id,a.plan,a.is_trial,a.trial_ends_at,a.trial_extended_at),update,db.prepare('INSERT INTO academy_audit_log(academy_id,actor_id,action,entity_id,details,created_at) VALUES(?,?,?,?,?,?)').bind(id,s.account.id,'platform_'+input.action,id,JSON.stringify(details),now)])}catch{fail('ADMIN_CONFLICT',409)}
 return {ok:true};
}
export async function contactMessage(db,input){
 const name=typeof input.name==='string'?input.name.trim():'',phone=typeof input.phone==='string'?input.phone.trim():'',email=typeof input.email==='string'?input.email.trim():'',message=typeof input.message==='string'?input.message.trim():'',ip=input.ipHash;
 if(!name||name.length>120||!phone||phone.length>40||email.length>254||email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||!message||message.length>4000||typeof ip!=='string'||!/^[a-f0-9]{64}$/.test(ip))fail('INVALID_CONTACT');
 const bucket=Math.floor(Date.now()/900000),id=crypto.randomUUID();
 const rate=await db.prepare("INSERT INTO playza_runtime_login_limits(bucket_key,bucket_start,attempts) VALUES(?,?,1) ON CONFLICT(bucket_key,bucket_start) DO UPDATE SET attempts=attempts+1 RETURNING attempts").bind('contact:'+ip,bucket).first();if(rate.attempts>4)fail('TOO_MANY_ATTEMPTS',429);
 await db.prepare('INSERT INTO contact_messages(id,name,phone,email,message,is_read,created_at) VALUES(?,?,?,?,?,0,?)').bind(id,name,phone,email||null,message,new Date().toISOString()).run();
 return {ok:true,id};
}
