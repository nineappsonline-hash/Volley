import {privateAcademyAsset} from './academy-media.mjs';
import { ApiError,uuid } from './security.mjs';
import { accountRole,profileJson,completionInput } from './account.mjs';

const LIVE_SESSION=`EXISTS(SELECT 1 FROM playza_runtime_sessions s JOIN _playza_auth_users u ON u.id=s.user_id
 WHERE s.user_id=? AND s.token_hash=? AND s.revoked_at IS NULL AND json_extract(u.record_json,'$.deleted_at') IS NULL
 AND (json_extract(u.record_json,'$.banned_until') IS NULL OR julianday(json_extract(u.record_json,'$.banned_until'))<=julianday('now')))`;
function notificationLink(value){if(typeof value!=='string'||!value.startsWith('/')||value.startsWith('//')||/[\\\u0000-\u0020\u007f]/.test(value))return null;try{return new URL(value,'https://playza.invalid').origin==='https://playza.invalid'?value:null;}catch{return null;}}
const TEXT={name:100,nickname:60,bio:1000,country:100,skill_level:40,position:80};
const BOOLEANS=new Set(['community_visible','notify_game_alerts','avatar_is_custom']);
const ARRAY_FIELDS=new Set(['availability_days','interested_sports']);
export function profileUpdates(input){
 if(!input||typeof input!=='object'||Array.isArray(input))throw new ApiError(400,'INVALID_PROFILE');
 const result={};
 for(const [key,value] of Object.entries(input)){
  if(Object.hasOwn(TEXT,key)){if(value===null&&key!=='name'){result[key]=null;continue;}if(typeof value!=='string'||value.trim().length>TEXT[key]||(key==='name'&&!value.trim()))throw new ApiError(400,'INVALID_PROFILE');result[key]=value.trim();}
  else if(BOOLEANS.has(key)){if(typeof value!=='boolean')throw new ApiError(400,'INVALID_PROFILE');result[key]=Number(value);}
  else if(ARRAY_FIELDS.has(key)){if(!Array.isArray(value)||value.length>14||value.some(v=>key==='availability_days'?(!Number.isInteger(v)||v<0||v>6):(typeof v!=='string'||v.length>60)))throw new ApiError(400,'INVALID_PROFILE');result[key]=JSON.stringify([...new Set(value)]);}
  else if(key==='username'){if(typeof value!=='string'||!/^\w{3,20}$/.test(value)||value!==value.toLowerCase())throw new ApiError(400,'INVALID_USERNAME');result[key]=value;}
  else if(key==='phone'){if(value!==null&&(typeof value!=='string'||!/^\+?[0-9\s()-]{8,20}$/.test(value.trim())))throw new ApiError(400,'INVALID_PROFILE');result[key]=value?.trim()??null;}
  else if(key==='gender'){if(!['male','female'].includes(value))throw new ApiError(400,'INVALID_PROFILE');result[key]=value;}
  else if(key==='birth_date'){if(value===null)result[key]=null;else result[key]=completionInput({phone:'01001234567',gender:'male',birth_date:value}).birth_date;}
  else if(key==='lat'||key==='lng'){if(value!==null&&(typeof value!=='number'||!Number.isFinite(value)||Math.abs(value)>(key==='lat'?90:180)))throw new ApiError(400,'INVALID_LOCATION');result[key]=value;}
  else if(key==='avatar_id'){if(typeof value!=='string'||!/^char-(0[1-9]|1\d|20)$/.test(value))throw new ApiError(400,'INVALID_AVATAR');result[key]=value;}
  else if(key==='avatar_url'){if(value!==null)throw new ApiError(409,'AVATAR_UPLOAD_REQUIRED');result[key]=null;}
  else throw new ApiError(400,'PROFILE_FIELD_NOT_ALLOWED');
 }
 if(!Object.keys(result).length)throw new ApiError(400,'EMPTY_PROFILE_UPDATE');
 return result;
}
export async function updateAccountProfile(db,session,input){
 const updates=profileUpdates(input),keys=Object.keys(updates),userId=session.account.id;
 const own=await db.prepare('SELECT id FROM profiles WHERE id=?').bind(userId).first();if(!own)throw new ApiError(409,'COMPLETE_PROFILE');
 const username=updates.username;
 const sql=`UPDATE profiles SET ${keys.map(k=>'"'+k+'"=?').join(',')} WHERE id=? AND ${LIVE_SESSION}`+
  (username!==undefined?` AND NOT EXISTS(SELECT 1 FROM profiles other WHERE other.id<>profiles.id AND lower(other.username)=?)`:'');
 const result=await db.prepare(sql).bind(...keys.map(k=>updates[k]),userId,userId,session.hash,...(username!==undefined?[username]:[])).run();
 if(result.meta.changes!==1){const live=await db.prepare(`SELECT 1 ok WHERE ${LIVE_SESSION}`).bind(userId,session.hash).first();if(!live)throw new ApiError(401,'NOT_AUTHENTICATED');throw new ApiError(409,'USERNAME_TAKEN');}
 const profile=await db.prepare('SELECT * FROM profiles WHERE id=?').bind(userId).first();return {profile:profileJson(profile,session.account)};
}
export async function usernameAvailability(db,session,input){
 if(typeof input.username!=='string'||!/^\w{3,20}$/.test(input.username)||input.username!==input.username.toLowerCase())throw new ApiError(400,'INVALID_USERNAME');
 const row=await db.prepare('SELECT 1 taken FROM profiles WHERE lower(username)=? AND id<>? LIMIT 1').bind(input.username,session.account.id).first();return {taken:!!row};
}
export async function accountNotifications(db,session,input){
 const limit=input.limit??30;if(!Number.isInteger(limit)||limit<1||limit>100)throw new ApiError(400,'INVALID_LIMIT');
 const result=await db.prepare('SELECT id,type,title,body,link,is_read,created_at FROM notifications WHERE recipient_id=? ORDER BY created_at DESC,id DESC LIMIT ?').bind(session.account.id,limit).all();return {notifications:result.results.map(n=>({...n,is_read:!!n.is_read,link:notificationLink(n.link)}))};
}
export async function readAccountNotifications(db,session,input){
 const ids=input.ids;if(ids!==undefined&&ids!==null&&(!Array.isArray(ids)||ids.length>100||ids.some(id=>!uuid(id))))throw new ApiError(400,'INVALID_NOTIFICATIONS');
 if(Array.isArray(ids)&&ids.length===0)return {ok:true};
 const result=await db.prepare(`UPDATE notifications SET is_read=1 WHERE recipient_id=? AND ${LIVE_SESSION}`+(ids?` AND id IN (${ids.map(()=>'?').join(',')})`:'')).bind(session.account.id,session.account.id,session.hash,...(ids??[])).run();return {ok:true,updated:result.meta.changes};
}
export async function accountAcademy(db,session){
 const p=await db.prepare('SELECT academy_id,is_active FROM profiles WHERE id=?').bind(session.account.id).first();if(!p?.academy_id)return {academy:null};
 const fields='id,name,slug,description,is_public,is_trial,trial_ends_at,trial_extended_at,created_at,address,governorate,area,cover_url,country,session_booking_enabled,platform_fee_percent,lat,lng,plan,logo_url,monthly_sessions,monthly_price,tryout_price';
 const manager=!!p.is_active&&['admin','super_admin'].includes(accountRole(session.account));
 const row=await db.prepare(`SELECT ${fields}${manager?',calendar_token,invite_code':''} FROM academies WHERE id=?`).bind(p.academy_id).first();
 if(!row)return {academy:null};for(const key of ['is_public','is_trial','session_booking_enabled'])row[key]=!!row[key];if(row.cover_url)row.cover_url=privateAcademyAsset(row.id,'cover');if(row.logo_url)row.logo_url=privateAcademyAsset(row.id,'logo');return {academy:row};
}

// Sport-follow settings preserve unrelated profile fields and concurrent edits.
const ACTIVE_ALERT_SPORTS=['Tennis','Padel','Basketball','Volleyball','Beach Volleyball'];
const HISTORIC_ALERT_SPORTS=['Football','Handball','Swimming','Squash','Table Tennis','Badminton','Gymnastics','Karate','Boxing','Athletics','Kung Fu','Taekwondo','CrossFit','Judo','Kickboxing','Wrestling','Archery','Fencing','Equestrian','Cycling','Weightlifting','Parkour'];
export async function accountGameAlerts(db,session,input){
 const uid=session.account.id;
 const get=()=>db.prepare('SELECT interested_sports,notify_game_alerts FROM profiles WHERE id=?').bind(uid).first();
 const asPrefs=row=>{let sports=[];try{sports=JSON.parse(row.interested_sports??'[]')}catch{throw new ApiError(409,'INVALID_STORED_PREFERENCES')}if(sports===null)sports=[];if(!Array.isArray(sports)||sports.some(s=>typeof s!=='string'))throw new ApiError(409,'INVALID_STORED_PREFERENCES');return {authenticated:true,interested_sports:sports,notify_game_alerts:!!row.notify_game_alerts}};
 if(input===null){const row=await get();if(!row)throw new ApiError(409,'COMPLETE_PROFILE');return asPrefs(row)}
 if(!input||typeof input.sport!=='string'||typeof input.following!=='boolean')throw new ApiError(400,'INVALID_PREFERENCE');
 const slug=input.sport.toLowerCase().replace(/\s+/g,'-');
 const canonical=[...ACTIVE_ALERT_SPORTS,...HISTORIC_ALERT_SPORTS].find(x=>x.toLowerCase().replace(/\s+/g,'-')===slug);
 if(!canonical||(input.following&&!ACTIVE_ALERT_SPORTS.includes(canonical)))throw new ApiError(400,'UNKNOWN_SPORT');
 for(let i=0;i<4;i++){
  const row=await get();if(!row)throw new ApiError(409,'COMPLETE_PROFILE');const prefs=asPrefs(row);
  const sports=prefs.interested_sports.filter(s=>s.trim().toLowerCase()!==canonical.toLowerCase());if(input.following)sports.push(canonical);
  const enabled=input.following||(sports.length>0&&prefs.notify_game_alerts);
  const r=await db.prepare(`UPDATE profiles SET interested_sports=?,notify_game_alerts=? WHERE id=? AND interested_sports IS ? AND notify_game_alerts IS ? AND ${LIVE_SESSION}`).bind(JSON.stringify(sports),Number(enabled),uid,row.interested_sports,row.notify_game_alerts,uid,session.hash).run();
  if(r.meta.changes===1)return {authenticated:true,interested_sports:sports,notify_game_alerts:enabled};
 }
 throw new ApiError(409,'PREFERENCES_CHANGED');
}
