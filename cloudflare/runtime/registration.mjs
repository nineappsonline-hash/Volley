import { ApiError,publicUser,sha256 } from './security.mjs';
import {profileJson} from './account.mjs';

// Private internal Worker endpoint. The Next.js server verifies same-origin,
// hashes the password with bcrypt and forwards only its hash and a keyed IP hash.
export async function registerMember(db,input) {
 if(!input||typeof input!=='object'||Array.isArray(input))throw new ApiError(400,'INVALID_SIGNUP');
 const email=typeof input.email==='string'?input.email.trim().toLowerCase():'';
 const name=typeof input.name==='string'?input.name.trim():'';
 const username=input.username;
 const phone=typeof input.phone==='string'?input.phone.trim():'';
 const country=typeof input.country==='string'?input.country.trim():'';
 const gender=input.gender;
 const date=input.birth_date;
 const birth=typeof date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(date)?new Date(date+'T00:00:00Z'):null;
 if(email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||
    !name||name.length>100||!/^\w{3,20}$/.test(username)||username!==username.toLowerCase()||
    !/^\+?[0-9\s()-]{8,20}$/.test(phone)||!country||country.length>100||
    !['male','female'].includes(gender)||!birth||Number.isNaN(birth.getTime())||
    birth.toISOString().slice(0,10)!==date||birth.getUTCFullYear()<1900||birth.getTime()>Date.now()||
    !/^\$2[aby]\$1[012]\$[./A-Za-z0-9]{53}$/.test(input.passwordHash??'')||
    !/^[0-9a-f]{64}$/.test(input.ipHash??''))throw new ApiError(400,'INVALID_SIGNUP');
 const emailHash=await sha256(email),window=Math.floor(Date.now()/900000);
 const limits=await db.batch([
  db.prepare("DELETE FROM playza_runtime_login_limits WHERE bucket_start<?").bind(window-2),
  db.prepare("INSERT INTO playza_runtime_login_limits(bucket_key,bucket_start,attempts) VALUES (?,?,1) ON CONFLICT(bucket_key,bucket_start) DO UPDATE SET attempts=attempts+1 RETURNING attempts").bind('register-ip:'+input.ipHash,window),
  db.prepare("INSERT INTO playza_runtime_login_limits(bucket_key,bucket_start,attempts) VALUES (?,?,1) ON CONFLICT(bucket_key,bucket_start) DO UPDATE SET attempts=attempts+1 RETURNING attempts").bind('register-email:'+emailHash,window),
 ]);
 if(limits[1].results[0].attempts>5||limits[2].results[0].attempts>3)throw new ApiError(429,'TOO_MANY_ATTEMPTS');
 const id=crypto.randomUUID(),now=new Date().toISOString();
 const account={id,email,encrypted_password:input.passwordHash,email_confirmed_at:null,confirmed_at:null,
   banned_until:null,deleted_at:null,is_anonymous:false,
   raw_app_meta_data:{provider:'email',providers:['email'],role:'member'},
   raw_user_meta_data:{name,username}};
 const token=Buffer.from(crypto.getRandomValues(new Uint8Array(48))).toString('hex'),hash=await sha256(token);
 try {
  await db.batch([
   db.prepare("INSERT INTO _playza_auth_users(id,record_json) VALUES (?,?)").bind(id,JSON.stringify(account)),
   db.prepare(`INSERT INTO profiles(id,email,name,username,phone,country,gender,birth_date,role,is_active,member_plan,community_visible,availability_days,interested_sports,join_date,created_at)
       VALUES (?,?,?,?,?,?,?,?,'member',0,'free',1,'[]','[]',?,?)`).bind(id,email,name,username,phone,country,gender,date,now.slice(0,10),now),
   db.prepare("INSERT INTO playza_runtime_sessions(token_hash,user_id,created_at,last_seen_at,provider) VALUES (?,?,?,?,'email')").bind(hash,id,now,now)
  ]);
 }catch(error){
  // Do not log values or SQLite exception text (may contain private data).
  if(/UNIQUE constraint failed|constraint failed/i.test(String(error)))throw new ApiError(409,'ACCOUNT_EXISTS');
  throw error;
 }
 const profile=await db.prepare('SELECT * FROM profiles WHERE id=?').bind(id).first();
 return {token,user:publicUser(account),profile:profileJson(profile,account)};
}
