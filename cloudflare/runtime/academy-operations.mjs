import {ApiError,uuid,sha256} from './security.mjs';
import {requireAcademyPermission,academyPermissionGuard} from './academy-permissions.mjs';
const fail=(code,status=409)=>{throw new ApiError(status,code)};
const check=(db,sql,...args)=>db.prepare('INSERT OR REPLACE INTO playza_runtime_assert(id,ok) VALUES(1,('+sql+'))').bind(...args);
const audit=(db,s,aid,action,id,details,now)=>db.prepare('INSERT INTO academy_audit_log(academy_id,actor_id,action,entity_id,details,created_at) VALUES(?,?,?,?,?,?)').bind(aid,s.account.id,action,id,JSON.stringify(details),now);
const text=(value,max,required=false)=>{if(value===undefined||value===null||value===''){if(required)fail('INVALID_INPUT',400);return null}if(typeof value!=='string'||value.trim().length>max||required&&!value.trim())fail('INVALID_INPUT',400);return value.trim()||null};
const idOrNull=v=>{if(v===null||v===''||v===undefined)return null;if(!uuid(v))fail('INVALID_ID',400);return v};
const email=v=>{const x=text(v,254);if(x&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x))fail('INVALID_EMAIL',400);return x};
const date=v=>{if(v===null||v===''||v===undefined)return null;if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(Date.parse(v+'T00:00:00Z'))||new Date(v+'T00:00:00Z').toISOString().slice(0,10)!==v)fail('INVALID_DATE',400);return v};
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Cairo'}).format(new Date());
const fields=(input,names)=>{if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!names.includes(k)))fail('INVALID_INPUT',400);return input};
const memberScope="SELECT count(*) FROM profiles WHERE id=? AND academy_id=? AND role='member'";
const activeLogin="SELECT count(*) FROM profiles p JOIN _playza_auth_users u ON u.id=p.id WHERE p.id=? AND p.academy_id=? AND p.role='member' AND p.is_active=1 AND p.email IS NOT NULL AND json_extract(u.record_json,'$.email_confirmed_at') IS NOT NULL AND lower(json_extract(u.record_json,'$.email'))=lower(p.email) AND json_extract(u.record_json,'$.deleted_at') IS NULL AND coalesce(json_extract(u.record_json,'$.is_anonymous'),0)=0 AND (json_extract(u.record_json,'$.banned_until') IS NULL OR julianday(json_extract(u.record_json,'$.banned_until'))<=julianday('now'))";
const branchScope='SELECT count(*) FROM academy_branches WHERE id=? AND academy_id=?';
const one=async(db,sql,...args)=>(await db.prepare(sql.replace('SELECT count(*)','SELECT count(*) n')).bind(...args).first())?.n===1;
export async function academyOperations(db,s,input,aid){
 const now=new Date().toISOString(),action=input.action;
 if(action==='set-staff'){
  const id=input.profileId,role=input.role,active=input.active;
  if(!uuid(id)||!['manager','receptionist','coach','finance'].includes(role)||typeof active!=='boolean')fail('INVALID_STAFF',400);
  await requireAcademyPermission(db,s,aid,'owner');if(!await one(db,activeLogin,id,aid))fail('ACTIVE_MEMBER_LOGIN_REQUIRED',403);
  const existing=await db.prepare('SELECT role,active FROM academy_staff WHERE academy_id=? AND profile_id=?').bind(aid,id).first();
  if(existing?.role===role&&existing.active===Number(active))return {ok:true,replayed:true};
  try{await db.batch([academyPermissionGuard(db,s,aid,'owner'),check(db,activeLogin,id,aid),db.prepare('INSERT INTO academy_staff(academy_id,profile_id,role,active,created_at) VALUES(?,?,?,?,?) ON CONFLICT(academy_id,profile_id) DO UPDATE SET role=excluded.role,active=excluded.active').bind(aid,id,role,Number(active),now),audit(db,s,aid,'staff_access',id,{role,active},now)])}catch{fail('STAFF_CONFLICT')}
  return {ok:true};
 }
 if(action==='member-details'){
  const id=input.memberId;if(!uuid(id))fail('INVALID_MEMBER',400);
  const d=fields(input.details,['branch_id','guardian_id','contact_email','emergency_name','emergency_phone','consent_status','consent_note']);
  await requireAcademyPermission(db,s,aid,'members');
  const member=await db.prepare("SELECT id,branch_id,guardian_id FROM profiles WHERE id=? AND academy_id=? AND role='member'").bind(id,aid).first();if(!member)fail('NOT_FOUND',404);
  const hasGuardian=Object.hasOwn(d,'guardian_id'),guardian=hasGuardian?idOrNull(d.guardian_id):member.guardian_id,branch=Object.hasOwn(d,'branch_id')?idOrNull(d.branch_id):member.branch_id;
  if(hasGuardian)await requireAcademyPermission(db,s,aid,'owner');
  const details=await db.prepare('SELECT * FROM academy_member_details WHERE member_id=? AND academy_id=?').bind(id,aid).first();
  const get=(k,fn)=>Object.hasOwn(d,k)?fn(d[k]):details?.[k]??null;
  const contact=get('contact_email',email),emergency=get('emergency_name',v=>text(v,120)),phone=get('emergency_phone',v=>text(v,50)),note=get('consent_note',v=>text(v,1000)),consent=get('consent_status',v=>text(v,20))??'not_recorded';
  if(!['not_recorded','granted','withdrawn'].includes(consent))fail('INVALID_CONSENT',400);
  const steps=[academyPermissionGuard(db,s,aid,'members'),check(db,"SELECT count(*) FROM profiles WHERE id=? AND academy_id=? AND role='member' AND branch_id IS ? AND guardian_id IS ?",id,aid,member.branch_id,member.guardian_id)];
  if(details)steps.push(check(db,'SELECT count(*) FROM academy_member_details WHERE member_id=? AND academy_id=? AND updated_at IS ?',id,aid,details.updated_at));else steps.push(check(db,'SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM academy_member_details WHERE member_id=?) THEN 1 ELSE 0 END',id));
  if(branch)steps.push(check(db,branchScope,branch,aid));
  if(hasGuardian){
   steps.push(academyPermissionGuard(db,s,aid,'owner'));
   if(guardian){if(guardian===id)fail('INVALID_GUARDIAN',400);
    // Require a verified adult account and prohibit cycles/chaining. Historical
    // links remain unchanged unless owner explicitly supplies a new value.
    steps.push(check(db,activeLogin+" AND p.guardian_id IS NULL AND p.birth_date IS NOT NULL AND p.birth_date<=date(?,'-18 years') AND NOT EXISTS(SELECT 1 FROM profiles x WHERE x.guardian_id=?)",guardian,aid,today(),id));
   }
  }
  steps.push(db.prepare('UPDATE profiles SET branch_id=?,guardian_id=? WHERE id=? AND academy_id=?').bind(branch,guardian,id,aid),
   db.prepare('INSERT INTO academy_member_details(member_id,academy_id,contact_email,emergency_name,emergency_phone,consent_status,consent_note,consent_recorded_at,updated_by,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(member_id) DO UPDATE SET contact_email=excluded.contact_email,emergency_name=excluded.emergency_name,emergency_phone=excluded.emergency_phone,consent_status=excluded.consent_status,consent_note=excluded.consent_note,consent_recorded_at=CASE WHEN academy_member_details.consent_status IS NOT excluded.consent_status THEN excluded.consent_recorded_at ELSE academy_member_details.consent_recorded_at END,updated_by=excluded.updated_by,updated_at=excluded.updated_at WHERE academy_member_details.academy_id=excluded.academy_id').bind(id,aid,contact,emergency,phone,consent,note,now,s.account.id,now),
   audit(db,s,aid,'member_details',id,{branch_id:branch,consent_status:consent},now));
  try{await db.batch(steps)}catch{fail('MEMBER_DETAILS_CONFLICT')}
  return {ok:true};
 }
 if(action==='save-lead'){
  await requireAcademyPermission(db,s,aid,'leads');
  const d=fields(input.details,['name','email','phone','stage','member_id','branch_id','trial_date','followup_date','notes']),id=input.leadId??input.requestId;
  if(!uuid(id))fail('REQUEST_ID_REQUIRED',400);
  const name=text(d.name,120,true),mail=email(d.email),phone=text(d.phone,50),stage=d.stage??'new',member=idOrNull(d.member_id),branch=idOrNull(d.branch_id),trial=date(d.trial_date),follow=date(d.followup_date),note=text(d.notes,2000);
  if(!['new','contacted','trial_booked','attended','joined','declined'].includes(stage)||stage==='joined'&&!member)fail('INVALID_LEAD_STAGE',400);
  const prior=await db.prepare('SELECT * FROM academy_leads WHERE id=?').bind(id).first();
  if(input.leadId&&(!prior||prior.academy_id!==aid))fail('NOT_FOUND',404);
  if(prior&&prior.academy_id!==aid)fail('NOT_FOUND',404);
  const identity={name,email:mail,phone,stage,member_id:member,branch_id:branch,trial_date:trial,followup_date:follow,notes:note};
  const same=prior&&Object.entries(identity).every(([k,v])=>prior[k]===v);
  if(same)return {id,replayed:true};
  if(prior&&!input.leadId)fail('REQUEST_ID_REUSED');
  const steps=[academyPermissionGuard(db,s,aid,'leads')];
  if(branch)steps.push(check(db,branchScope,branch,aid));if(member)steps.push(check(db,memberScope,member,aid));
  if(prior){steps.push(check(db,'SELECT count(*) FROM academy_leads WHERE id=? AND academy_id=? AND updated_at IS ?',id,aid,prior.updated_at),db.prepare('UPDATE academy_leads SET name=?,email=?,phone=?,stage=?,member_id=?,branch_id=?,trial_date=?,followup_date=?,notes=?,updated_at=? WHERE id=? AND academy_id=?').bind(name,mail,phone,stage,member,branch,trial,follow,note,now,id,aid));}
  else steps.push(db.prepare('INSERT INTO academy_leads(id,academy_id,name,email,phone,stage,member_id,branch_id,trial_date,followup_date,notes,updated_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(id,aid,name,mail,phone,stage,member,branch,trial,follow,note,now,now));
  if(prior?.trial_request_id&&['joined','declined'].includes(stage))steps.push(db.prepare('UPDATE trial_requests SET status=? WHERE id=? AND academy_id=?').bind(stage==='joined'?'converted':'declined',prior.trial_request_id,aid));
  steps.push(audit(db,s,aid,'inquiry_stage',id,{stage},now));
  try{await db.batch(steps)}catch{fail('LEAD_CONFLICT')}
  return {id};
 }
 if(action==='renewal-reminder'){
  const member=input.memberId,id=input.requestId;if(!uuid(member)||!uuid(id))fail('INVALID_REMINDER',400);
  await requireAcademyPermission(db,s,aid,'leads');if(!await one(db,activeLogin,member,aid))fail('ACTIVE_MEMBER_LOGIN_REQUIRED',403);
  const prior=await db.prepare('SELECT academy_id,member_id,notification_id FROM academy_outreach WHERE request_id=?').bind(id).first();
  if(prior){if(prior.academy_id===aid&&prior.member_id===member&&prior.notification_id)return {id:prior.notification_id,replayed:true};fail('REQUEST_ID_REUSED')}
  const allowed="SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM notification_preferences WHERE user_id=? AND payments=0) THEN 1 ELSE 0 END";
  const nid=crypto.randomUUID();
  try{await db.batch([academyPermissionGuard(db,s,aid,'leads'),check(db,activeLogin,member,aid),check(db,allowed,member),check(db,'SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM academy_outreach WHERE academy_id=? AND member_id=? AND julianday(created_at)>julianday(?)-1) THEN 1 ELSE 0 END',aid,member,now),
   db.prepare("INSERT INTO notifications(id,recipient_id,type,title,body,link,is_read,created_at) VALUES(?,?,'renewal','Academy training renewal / تجديد اشتراك التدريب','Review your training package with your academy. / راجع باقة التدريب مع أكاديميتك.','/profile#training-renewal',0,?)").bind(nid,member,now),
   check(db,'SELECT count(*) FROM notifications WHERE id=? AND recipient_id=?',nid,member),
   db.prepare("INSERT INTO academy_outreach(id,academy_id,member_id,actor_id,request_id,notification_id,channel,status,created_at) VALUES(?,?,?,?,?,?,'in_app','sent',?)").bind(crypto.randomUUID(),aid,member,s.account.id,id,nid,now),
   db.prepare('UPDATE profiles SET last_reminded_at=? WHERE id=? AND academy_id=?').bind(now,member,aid),audit(db,s,aid,'renewal_reminder',member,{channel:'in_app',notification:nid},now)])}catch{fail('REMINDER_DISABLED_OR_COOLDOWN')}
  return {id:nid};
 }
 fail('INVALID_ACTION',400);
}
