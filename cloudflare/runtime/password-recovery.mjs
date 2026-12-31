import {ApiError,sha256} from './security.mjs';
const validHash=v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);
export async function requestPasswordReset(db,input){
 const email=typeof input.email==='string'?input.email.trim().toLowerCase():'';
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254||
   !validHash(input.ipHash)||!validHash(input.tokenHash))throw new ApiError(400,'INVALID_RESET');
 const now=new Date(),window=Math.floor(now.getTime()/900000),key=await sha256(email);
 const limits=await db.batch([
  db.prepare('DELETE FROM playza_runtime_login_limits WHERE bucket_start<?').bind(window-2),
  db.prepare('INSERT INTO playza_runtime_login_limits(bucket_key,bucket_start,attempts) VALUES (?,?,1) ON CONFLICT(bucket_key,bucket_start) DO UPDATE SET attempts=attempts+1 RETURNING attempts').bind('reset-email:'+key,window),
  db.prepare('INSERT INTO playza_runtime_login_limits(bucket_key,bucket_start,attempts) VALUES (?,?,1) ON CONFLICT(bucket_key,bucket_start) DO UPDATE SET attempts=attempts+1 RETURNING attempts').bind('reset-ip:'+input.ipHash,window)
 ]);
 // Generic response never reveals account presence.
 if(limits[1].results[0].attempts>3||limits[2].results[0].attempts>10)return {deliver:false};
 const row=await db.prepare("SELECT id,record_json FROM _playza_auth_users WHERE lower(json_extract(record_json,'$.email'))=? LIMIT 2").bind(email).all();
 if(row.results.length!==1)return {deliver:false};
 const account=JSON.parse(row.results[0].record_json);
 if(!account.email_confirmed_at||account.deleted_at||account.is_anonymous||account.banned_until&&Date.parse(account.banned_until)>now.getTime())return {deliver:false};
 const until=new Date(now.getTime()+20*60*1000).toISOString();
 await db.batch([
  db.prepare("DELETE FROM playza_runtime_password_resets WHERE expires_at<? OR used_at IS NOT NULL").bind(now.toISOString()),
  db.prepare("INSERT INTO playza_runtime_password_resets(token_hash,user_id,requested_at,expires_at) VALUES (?,?,?,?)").bind(input.tokenHash,row.results[0].id,now.toISOString(),until)
 ]);
 return {deliver:true,recipient:account.email};
}
export async function confirmPasswordReset(db,input){
 if(!validHash(input.tokenHash)||!/^\$2[aby]\$1[012]\$[./A-Za-z0-9]{53}$/.test(input.passwordHash??''))
  throw new ApiError(400,'INVALID_RESET');
 const now=new Date().toISOString();
 try{await db.batch([
  db.prepare(`INSERT OR REPLACE INTO playza_runtime_assert(id,ok) VALUES(1,(SELECT count(*) FROM playza_runtime_password_resets r JOIN _playza_auth_users u ON u.id=r.user_id WHERE r.token_hash=? AND r.used_at IS NULL AND r.expires_at>? AND json_extract(u.record_json,'$.email_confirmed_at') IS NOT NULL AND json_extract(u.record_json,'$.deleted_at') IS NULL AND coalesce(json_extract(u.record_json,'$.is_anonymous'),0)=0 AND (json_extract(u.record_json,'$.banned_until') IS NULL OR julianday(json_extract(u.record_json,'$.banned_until'))<=julianday('now'))))`).bind(input.tokenHash,now),
  db.prepare(`UPDATE _playza_auth_users SET record_json=json_set(record_json,'$.encrypted_password',?) WHERE id=(SELECT user_id FROM playza_runtime_password_resets WHERE token_hash=?)`).bind(input.passwordHash,input.tokenHash),
  db.prepare(`UPDATE playza_runtime_password_resets SET used_at=? WHERE user_id=(SELECT user_id FROM playza_runtime_password_resets WHERE token_hash=?) AND used_at IS NULL`).bind(now,input.tokenHash),
  db.prepare(`UPDATE playza_runtime_sessions SET revoked_at=? WHERE user_id=(SELECT user_id FROM playza_runtime_password_resets WHERE token_hash=?) AND revoked_at IS NULL`).bind(now,input.tokenHash)
 ])}catch{throw new ApiError(400,'RESET_EXPIRED')}
 return {ok:true};
}
