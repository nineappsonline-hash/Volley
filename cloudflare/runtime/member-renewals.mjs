import {ApiError,uuid} from './security.mjs';
import {piastres} from './games.mjs';
import {requireAcademyPermission} from './academy-permissions.mjs';
const fail=(code,status=409)=>{throw new ApiError(status,code)};
const check=(db,sql,...args)=>db.prepare('INSERT OR REPLACE INTO playza_runtime_assert(id,ok) VALUES(1,('+sql+'))').bind(...args);
const live="SELECT count(*) FROM playza_runtime_sessions s JOIN _playza_auth_users u ON u.id=s.user_id WHERE s.user_id=? AND s.token_hash=? AND s.revoked_at IS NULL AND json_extract(u.record_json,'$.deleted_at') IS NULL AND coalesce(json_extract(u.record_json,'$.is_anonymous'),0)=0 AND (json_extract(u.record_json,'$.banned_until') IS NULL OR julianday(json_extract(u.record_json,'$.banned_until'))<=julianday('now'))";
const scope="SELECT count(*) FROM profiles p WHERE p.id=? AND p.academy_id=? AND p.role='member' AND p.is_active=1 AND (p.id=? OR (p.guardian_id=? AND NOT EXISTS(SELECT 1 FROM academy_member_details d WHERE d.member_id=p.id AND d.academy_id=p.academy_id AND d.consent_status='withdrawn') AND EXISTS(SELECT 1 FROM profiles g WHERE g.id=? AND g.academy_id=p.academy_id AND g.is_active=1 AND g.guardian_id IS NULL)))";
export async function memberRenewals(db,s,input){
 const uid=s.account.id,profile=await db.prepare('SELECT academy_id FROM profiles WHERE id=?').bind(uid).first();
 const member=input.memberId??uid,action=input.action;
 if(!uuid(member))fail('INVALID_MEMBER',400);
 if(input.admin===true){
  if(action!=='renewal-list'||!uuid(profile?.academy_id))fail('NOT_FOUND',404);
  await requireAcademyPermission(db,s,profile.academy_id,'finance');
  const {results}=await db.prepare('SELECT id,member_id,academy_id,plan_id,plan_name,sessions,amount,status,payment_id,created_at,resolved_at FROM renewal_requests WHERE academy_id=? AND (? IS NULL OR member_id=?) ORDER BY created_at DESC,id LIMIT 501').bind(profile.academy_id,input.memberId??null,input.memberId??null).all();
  if(results.length>500)fail('RENEWAL_PAGINATION_REQUIRED');return {rows:results};
 }
 const p=await db.prepare('SELECT id,academy_id FROM profiles WHERE id=?').bind(member).first();if(!uuid(p?.academy_id)){if(member===uid&&action==='renewal-list')return {rows:[]};fail('NOT_FOUND',404);}
 const allowed=await db.prepare(scope.replace('SELECT count(*)','SELECT count(*) n')).bind(member,p.academy_id,uid,uid,uid).first();if(allowed?.n!==1)fail('NOT_FOUND',404);
 if(action==='renewal-plans'){
  if(input.academyId&&input.academyId!==p.academy_id)fail('NOT_FOUND',404);
  const {results}=await db.prepare('SELECT id,name,price,sessions_count FROM membership_plans WHERE academy_id=? AND is_active=1 AND price IS NOT NULL ORDER BY name,id LIMIT 100').bind(p.academy_id).all();return {rows:results};
 }
 if(action==='renewal-list'){const {results}=await db.prepare('SELECT id,member_id,academy_id,plan_id,plan_name,sessions,amount,status,payment_id,created_at,resolved_at FROM renewal_requests WHERE member_id=? AND academy_id=? ORDER BY created_at DESC,id LIMIT 501').bind(member,p.academy_id).all();if(results.length>500)fail('RENEWAL_PAGINATION_REQUIRED');return {rows:results}}
 if(action!=='request-renewal'||!uuid(input.planId))fail('INVALID_RENEWAL',400);
 const plan=await db.prepare('SELECT * FROM membership_plans WHERE id=? AND academy_id=? AND is_active=1 AND price IS NOT NULL').bind(input.planId,p.academy_id).first();if(!plan)fail('PLAN_NOT_AVAILABLE',404);
 const amount=piastres(plan.price);if(amount>1000000000||!Number.isInteger(plan.sessions_count)||plan.sessions_count<1||plan.sessions_count>1000)fail('INVALID_PLAN');
 const pending=()=>db.prepare("SELECT id,plan_id,amount,sessions FROM renewal_requests WHERE member_id=? AND status='pending'").bind(member).first();
 const prior=await pending();if(prior){if(prior.plan_id===plan.id&&prior.amount===amount/100&&prior.sessions===plan.sessions_count)return {id:prior.id,replayed:true};fail('RENEWAL_ALREADY_PENDING')}
 const id=crypto.randomUUID();
 try{await db.batch([check(db,live,uid,s.hash),check(db,scope,member,p.academy_id,uid,uid,uid),check(db,'SELECT count(*) FROM membership_plans WHERE id=? AND academy_id=? AND is_active=1 AND name IS ? AND price IS ? AND sessions_count IS ?',plan.id,p.academy_id,plan.name,plan.price,plan.sessions_count),
  db.prepare("INSERT INTO renewal_requests(id,member_id,academy_id,requested_by,plan_id,plan_name,sessions,amount,status,created_at) VALUES(?,?,?,?,?,?,?,?,'pending',?)").bind(id,member,p.academy_id,uid,plan.id,plan.name,plan.sessions_count,amount/100,new Date().toISOString())
 ])}catch{const old=await pending();if(old?.plan_id===plan.id&&old.amount===amount/100&&old.sessions===plan.sessions_count)return {id:old.id,replayed:true};fail('RENEWAL_CONFLICT')}
 return {id};
}
