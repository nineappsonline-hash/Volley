import {ApiError,isPlatformAdmin,uuid} from './security.mjs';
const active="json_extract(u.record_json,'$.deleted_at') IS NULL AND (json_extract(u.record_json,'$.banned_until') IS NULL OR julianday(json_extract(u.record_json,'$.banned_until'))<=julianday('now')) AND coalesce(json_extract(u.record_json,'$.is_anonymous'),0)=0";
const map={owner:[],read:['manager','receptionist','coach','finance'],training:['manager'],bookings:['manager','receptionist'],finance:['manager','finance'],attendance:['manager','receptionist','coach'],members:['manager','receptionist'],leads:['manager','receptionist'],audit:['manager']};
export function academyPermissionQuery(session,academy,cap){
 const uid=session.account.id;if(!uuid(academy)||!map[cap])throw new ApiError(403,'ACADEMY_PERMISSION_REQUIRED');
 const roles=map[cap],admin=isPlatformAdmin(session.account);
 const sql=`SELECT count(*) FROM playza_runtime_sessions s JOIN _playza_auth_users u ON u.id=s.user_id WHERE s.user_id=? AND s.token_hash=? AND s.revoked_at IS NULL AND ${active}`+
 (admin?" AND lower(json_extract(u.record_json,'$.email'))=? AND json_extract(u.record_json,'$.email_confirmed_at') IS NOT NULL":` AND EXISTS(SELECT 1 FROM profiles p WHERE p.id=u.id AND p.academy_id=? AND p.is_active=1 AND (p.role='admin' OR (p.role='member' AND EXISTS(SELECT 1 FROM academy_staff x WHERE x.academy_id=p.academy_id AND x.profile_id=p.id AND x.active=1 AND x.role IN(${roles.map(()=>'?').join(',')})))))`);
 return {sql,args:[uid,session.hash,...(admin?[session.account.email.toLowerCase()]:[academy,...roles])]};
}
export async function requireAcademyPermission(db,s,academy,cap){
 const {sql,args}=academyPermissionQuery(s,academy,cap),row=await db.prepare(sql.replace('SELECT count(*)','SELECT count(*) AS n')).bind(...args).first();
 if(Number(row?.n)!==1)throw new ApiError(403,'ACADEMY_PERMISSION_REQUIRED');
}
export function academyPermissionGuard(db,s,academy,cap){
 const {sql,args}=academyPermissionQuery(s,academy,cap);return db.prepare('INSERT OR REPLACE INTO playza_runtime_assert(id,ok) VALUES(1,('+sql+'))').bind(...args);
}
