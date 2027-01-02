import {ApiError,sha256} from './security.mjs';
const fail=(code,status=400)=>{throw new ApiError(status,code)};
const allowedHosts=new Set(['fcm.googleapis.com','android.googleapis.com','updates.push.services.mozilla.com','push.services.mozilla.com','web.push.apple.com','wns.windows.com','notify.windows.com']);
export function validatePushEndpoint(raw){
 if(typeof raw!=='string'||raw.length>2048)fail('INVALID_PUSH_ENDPOINT');
 let url;try{url=new URL(raw)}catch{fail('INVALID_PUSH_ENDPOINT')}
 if(url.protocol!=='https:'||url.username||url.password||url.hash||url.port||!url.pathname||url.pathname==='/'||!(allowedHosts.has(url.hostname)||url.hostname.endsWith('.notify.windows.com')||url.hostname.endsWith('.push.apple.com')))fail('INVALID_PUSH_ENDPOINT');
 return url.href;
}
function key(raw,bytes){if(typeof raw!=='string'||!/^[A-Za-z0-9_-]+={0,2}$/.test(raw))fail('INVALID_PUSH_KEY');let out;try{out=Uint8Array.from(atob(raw.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(raw.length/4)*4,'=')),c=>c.charCodeAt(0));}catch{fail('INVALID_PUSH_KEY')}if(out.length!==bytes||bytes===65&&out[0]!==4)fail('INVALID_PUSH_KEY');return raw.replace(/=+$/,'')}
// Expected project is independently configured; the credential alone never authorizes a project switch.
export const expectedMobileProject=env=>typeof env.PLAYZA_FCM_PROJECT_ID==='string'&&/^[a-z][a-z0-9-]{4,62}$/.test(env.PLAYZA_FCM_PROJECT_ID)?env.PLAYZA_FCM_PROJECT_ID:null;
export function mobileProjectConfigured(env){const project=expectedMobileProject(env);if(!project)return false;try{const a=JSON.parse(env.PLAYZA_FCM_SERVICE_ACCOUNT);return a?.project_id===project&&typeof a.client_email==='string'&&/^[^\s@]+@[^\s@]+\.iam\.gserviceaccount\.com$/.test(a.client_email)&&typeof a.private_key==='string'&&a.private_key.includes('-----BEGIN PRIVATE KEY-----')&&a.private_key.includes('-----END PRIVATE KEY-----')}catch{return false}}
const token=raw=>{if(typeof raw!=='string'||raw.length<20||raw.length>4096||!/^[A-Za-z0-9:_-]+$/.test(raw))fail('INVALID_MOBILE_TOKEN');return raw};
const guard=(db,s)=>db.prepare("INSERT OR REPLACE INTO playza_runtime_assert(id,ok) SELECT 1,count(*) FROM playza_runtime_sessions s JOIN _playza_auth_users u ON u.id=s.user_id WHERE s.user_id=? AND s.token_hash=? AND s.revoked_at IS NULL AND json_extract(u.record_json,'$.deleted_at') IS NULL AND (json_extract(u.record_json,'$.banned_until') IS NULL OR julianday(json_extract(u.record_json,'$.banned_until'))<=julianday('now')) AND coalesce(json_extract(u.record_json,'$.is_anonymous'),0)=0").bind(s.account.id,s.hash);
export async function pushRegistration(db,s,input,environment={}){
 const kind=input.kind,op=input.action,uid=s.account.id,now=new Date().toISOString();
 if(!['register','remove','status'].includes(op)||!['web','mobile'].includes(kind))fail('INVALID_PUSH_ACTION');
 const item=kind==='web'?validatePushEndpoint(input.endpoint):token(input.token),device=await sha256(item);
 const registered=kind==='web'?'push_subscriptions':'mobile_push_tokens',column=kind==='web'?'endpoint':'token';
 const project=kind==='mobile'?expectedMobileProject(environment):null;
 const config=environment.PLAYZA_PUSH_DISPATCH_ENABLED==='true'&&Number.isFinite(Date.parse(environment.PLAYZA_PUSH_ENABLED_AT??''))&&Date.parse(environment.PLAYZA_PUSH_ENABLED_AT)<=Date.now()&&(kind==='web'?Boolean(environment.PLAYZA_VAPID_PUBLIC_KEY&&environment.PLAYZA_VAPID_PRIVATE_KEY&&environment.PLAYZA_VAPID_SUBJECT):mobileProjectConfigured(environment));
 // Missing/mismatched app metadata cannot relabel an imported or old token.
 if(kind==='mobile'){
  if(!project)return {registered:false,deliveryConfigured:false,reason:'MOBILE_PROJECT_NOT_CONFIGURED'};
  if(input.firebaseProject!==project)return {registered:false,deliveryConfigured:false,reason:'MOBILE_PROJECT_MISMATCH'};
  const old=await db.prepare('SELECT firebase_project FROM mobile_push_tokens WHERE token=?').bind(item).first();
  if(old&&old.firebase_project!==project)return {registered:false,deliveryConfigured:false,reason:'MOBILE_TOKEN_PROJECT_MISMATCH'};
 }
 if(op==='status'){const r=await db.prepare(`SELECT 1 ok FROM ${registered} d JOIN playza_native_push_sessions p ON p.kind=? AND p.device_key=? AND p.user_id=d.user_id WHERE d.${column}=? AND d.user_id=? AND p.session_hash=? AND p.firebase_project IS ? ${kind==='mobile'?'AND d.firebase_project=?':''}`).bind(kind,device,item,uid,s.hash,project,...(kind==='mobile'?[project]:[])).first();return {registered:!!r,deliveryConfigured:config};}
 const b=[guard(db,s)];
 if(op==='remove'){
  b.push(db.prepare(`DELETE FROM ${registered} WHERE ${column}=? AND user_id=?`).bind(item,uid),db.prepare('DELETE FROM playza_native_push_sessions WHERE kind=? AND device_key=? AND user_id=?').bind(kind,device,uid));
 }else if(kind==='web'){
  const p256dh=key(input.p256dh,65),auth=key(input.auth,16);
  b.push(db.prepare('INSERT INTO push_subscriptions(id,user_id,endpoint,p256dh,auth,created_at) VALUES(?,?,?,?,?,?) ON CONFLICT(endpoint) DO UPDATE SET user_id=excluded.user_id,p256dh=excluded.p256dh,auth=excluded.auth,created_at=excluded.created_at').bind(crypto.randomUUID(),uid,item,p256dh,auth,now));
 }else{
  if(!['android','ios'].includes(input.platform))fail('INVALID_PLATFORM');
  b.push(db.prepare("INSERT OR REPLACE INTO playza_runtime_assert(id,ok) SELECT 1,CASE WHEN EXISTS(SELECT 1 FROM mobile_push_tokens WHERE token=? AND firebase_project IS NOT ?) THEN 0 ELSE 1 END").bind(item,project),db.prepare('INSERT INTO mobile_push_tokens(token,user_id,platform,updated_at,firebase_project) VALUES(?,?,?,?,?) ON CONFLICT(token) DO UPDATE SET user_id=excluded.user_id,platform=excluded.platform,updated_at=excluded.updated_at WHERE mobile_push_tokens.firebase_project=excluded.firebase_project').bind(item,uid,input.platform,now,project));
 }
 if(op==='register')b.push(db.prepare('INSERT INTO playza_native_push_sessions(kind,device_key,user_id,session_hash,updated_at,firebase_project) VALUES(?,?,?,?,?,?) ON CONFLICT(kind,device_key) DO UPDATE SET user_id=excluded.user_id,session_hash=excluded.session_hash,firebase_project=excluded.firebase_project,updated_at=CASE WHEN playza_native_push_sessions.user_id=excluded.user_id AND playza_native_push_sessions.session_hash=excluded.session_hash AND playza_native_push_sessions.firebase_project IS excluded.firebase_project THEN playza_native_push_sessions.updated_at ELSE excluded.updated_at END').bind(kind,device,uid,s.hash,now,project));
 try{await db.batch(b)}catch{fail('PUSH_REGISTRATION_CONFLICT',409)}
 return {registered:op==='register',deliveryConfigured:config};
}
