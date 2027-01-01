import {academyPermissionQuery} from './academy-permissions.mjs';
import { ApiError,isPlatformAdmin } from './security.mjs';
export function accountRole(account){
 if(isPlatformAdmin(account))return 'super_admin';
 return ['admin','playground_owner'].includes(account.raw_app_meta_data?.role)?account.raw_app_meta_data.role:'member';
}
export function profileJson(row,account){
 if(!row)return null;
 const result={...row,role:accountRole(account)};
 // Expired time-limited Pro grants no longer appear active; keep stored grant and historical payment intact.
 if(result.member_plan==='premium'&&Number.isFinite(Date.parse(result.premium_expires_at??''))&&Date.parse(result.premium_expires_at)<=Date.now())result.member_plan='free';
 for(const field of ['availability_days','interested_sports']){try{result[field]=typeof row[field]==='string'?JSON.parse(row[field]):row[field]??[];if(!Array.isArray(result[field]))result[field]=[];}catch{result[field]=[];}}
 for(const field of ['is_active','community_visible','notify_game_alerts','avatar_is_custom','is_parent'])if(field in result)result[field]=!!result[field];
 return result;
}
export function completionInput(input){
 const phone=typeof input.phone==='string'?input.phone.trim():'';
 const gender=input.gender,birthDate=input.birth_date;
 if(!/^\+?[0-9\s()-]{8,20}$/.test(phone)||!['male','female'].includes(gender)||typeof birthDate!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(birthDate))throw new ApiError(400,'INVALID_PROFILE');
 const birth=new Date(birthDate+'T00:00:00Z');
 if(Number.isNaN(birth.getTime())||birth.toISOString().slice(0,10)!==birthDate||birth.getTime()>Date.now()||birth.getUTCFullYear()<1900)throw new ApiError(400,'INVALID_PROFILE');
 return {phone,gender,birth_date:birthDate};
}
export async function completeAccountProfile(db,session,input){
 const fields=completionInput(input),account=session.account;
 if(accountRole(account)!=='member')throw new ApiError(403,'MEMBER_PROFILE_REQUIRED');
 const existing=await db.prepare('SELECT role FROM profiles WHERE id=?').bind(account.id).first();
 if(existing&&existing.role!=='member')throw new ApiError(403,'MEMBER_PROFILE_REQUIRED');
 const name=String(account.raw_user_meta_data?.name||account.raw_user_meta_data?.full_name||account.email?.split('@')[0]||'Player').slice(0,100),now=new Date().toISOString();
 // Caller-supplied IDs/roles/academy or plan fields are never used. Snapshot
 // tables have no guaranteed PK, so use INSERT..WHERE NOT EXISTS in one batch.
 await db.batch([
  db.prepare(`INSERT INTO profiles(id,email,role,name,phone,gender,birth_date,join_date,created_at,is_active,member_plan,community_visible,availability_days,interested_sports)
   SELECT u.id,json_extract(u.record_json,'$.email'),'member',?,?,?,?,?,?,1,'free',1,'[]','[]' FROM _playza_auth_users u
   WHERE u.id=? AND json_extract(u.record_json,'$.deleted_at') IS NULL AND
   (json_extract(u.record_json,'$.banned_until') IS NULL OR julianday(json_extract(u.record_json,'$.banned_until'))<=julianday('now'))
   AND EXISTS(SELECT 1 FROM playza_runtime_sessions s WHERE s.user_id=u.id AND s.token_hash=? AND s.revoked_at IS NULL)
   AND NOT EXISTS(SELECT 1 FROM profiles p WHERE p.id=u.id)`)
   .bind(name,fields.phone,fields.gender,fields.birth_date,now.slice(0,10),now,account.id,session.hash),
  db.prepare(`UPDATE profiles SET phone=?,gender=?,birth_date=? WHERE id=? AND role='member'
   AND EXISTS(SELECT 1 FROM _playza_auth_users u JOIN playza_runtime_sessions s ON s.user_id=u.id WHERE u.id=profiles.id AND s.token_hash=? AND s.revoked_at IS NULL AND json_extract(u.record_json,'$.deleted_at') IS NULL
   AND (json_extract(u.record_json,'$.banned_until') IS NULL OR julianday(json_extract(u.record_json,'$.banned_until'))<=julianday('now')))`)
   .bind(fields.phone,fields.gender,fields.birth_date,account.id,session.hash),
 ]);
 const profile=await db.prepare('SELECT * FROM profiles WHERE id=?').bind(account.id).first();
 if(profile?.phone!==fields.phone||profile.gender!==fields.gender||profile.birth_date!==fields.birth_date)throw new ApiError(409,'PROFILE_NOT_SAVED');
 return {profile:profileJson(profile,account)};
}
export async function accountContext(db,session){
 const profile=await db.prepare('SELECT * FROM profiles WHERE id=?').bind(session.account.id).first();
 if(!profile?.academy_id)return {academy:null,isCoach:false,hasAcademyWorkspace:false};
 const academy=await db.prepare('SELECT plan,is_trial,trial_ends_at FROM academies WHERE id=?').bind(profile.academy_id).first();
 const coach=await db.prepare('SELECT id FROM coaches WHERE profile_id=? AND academy_id=? LIMIT 1').bind(profile.id,profile.academy_id).first();
 const q=academyPermissionQuery(session,profile.academy_id,'read'),access=await db.prepare(q.sql.replace('SELECT count(*)','SELECT count(*) n')).bind(...q.args).first();
 return {academy:academy?{plan:academy.plan,isTrial:!!academy.is_trial,trialEndsAt:academy.trial_ends_at}:null,isCoach:!!coach,hasAcademyWorkspace:access?.n===1};
}
