import { googleSession } from './auth.mjs';
import { ApiError,accountAllowed,publicUser,sha256,uuid } from './security.mjs';

// Operator-approved recovery of one migrated Gmail account whose Google
// identity was lost upstream. Only the trusted server's verified Google token
// can reach this endpoint. Never enable general email-based account merging.
export async function migratedGoogleSession(db,input,approvedUserId,allowNewAccount=false) {
  try{return await googleSession(db,input);}
  catch(error){if(!(error instanceof ApiError)||error.code!=='GOOGLE_ACCOUNT_LINK_REQUIRED')throw error;}
  if(allowNewAccount){
    const created=await signupNewGoogleMember(db,input);
    if(created)return created;
  }
  if(!uuid(approvedUserId)||!input.email.toLowerCase().endsWith('@gmail.com'))throw new ApiError(409,'GOOGLE_ACCOUNT_LINK_REQUIRED');
  const row=await db.prepare('SELECT record_json FROM _playza_auth_users WHERE id=?').bind(approvedUserId).first();
  const account=row?JSON.parse(row.record_json):null;
  if(!accountAllowed(account)||!account.email_confirmed_at||account.email?.toLowerCase()!==input.email.toLowerCase())throw new ApiError(409,'GOOGLE_ACCOUNT_LINK_REQUIRED');
  const token=Buffer.from(crypto.getRandomValues(new Uint8Array(48))).toString('hex'),hash=await sha256(token),now=new Date().toISOString();
  const result=await db.batch([
    db.prepare(`INSERT INTO playza_runtime_google_recovery(subject,user_id,verified_email,linked_at)
      SELECT ?,id,?,? FROM _playza_auth_users u WHERE id=? AND lower(json_extract(record_json,'$.email'))=?
      AND json_extract(record_json,'$.email_confirmed_at') IS NOT NULL
      AND json_extract(record_json,'$.deleted_at') IS NULL
      AND (json_extract(record_json,'$.banned_until') IS NULL OR julianday(json_extract(record_json,'$.banned_until'))<=julianday('now'))
      AND NOT EXISTS(SELECT 1 FROM _playza_auth_identities i WHERE json_extract(i.record_json,'$.provider')='google' AND (i.user_id=u.id OR coalesce(json_extract(i.record_json,'$.provider_id'),json_extract(i.record_json,'$.identity_data.sub'))=?))
      ON CONFLICT DO NOTHING`).bind(input.subject,input.email.toLowerCase(),now,approvedUserId,input.email.toLowerCase(),input.subject),
    db.prepare(`INSERT INTO playza_runtime_sessions(token_hash,user_id,created_at,last_seen_at,provider)
      SELECT ?,u.id,?,?,'google' FROM _playza_auth_users u JOIN playza_runtime_google_recovery r ON r.user_id=u.id
      WHERE u.id=? AND r.subject=? AND r.verified_email=? AND lower(json_extract(u.record_json,'$.email'))=r.verified_email
      AND json_extract(u.record_json,'$.email_confirmed_at') IS NOT NULL AND json_extract(u.record_json,'$.deleted_at') IS NULL
      AND (json_extract(u.record_json,'$.banned_until') IS NULL OR julianday(json_extract(u.record_json,'$.banned_until'))<=julianday('now'))
      AND NOT EXISTS(SELECT 1 FROM _playza_auth_identities i WHERE json_extract(i.record_json,'$.provider')='google' AND (i.user_id=u.id OR coalesce(json_extract(i.record_json,'$.provider_id'),json_extract(i.record_json,'$.identity_data.sub'))=?))`)
      .bind(hash,now,now,approvedUserId,input.subject,input.email.toLowerCase(),input.subject),
  ]);
  if(result[1].meta.changes!==1)throw new ApiError(409,'GOOGLE_ACCOUNT_LINK_REQUIRED');
  const user=publicUser(account);user.app_metadata.provider='google';return {token,user};
}

// A verified Google subject may create a brand-new member only if neither email
// nor identity exists. Imported accounts always retain their original UUID.
export async function signupNewGoogleMember(db,input) {
  const email=typeof input.email==='string'?input.email.trim().toLowerCase():'';
  if(input.emailVerified!==true||typeof input.subject!=='string'||!input.subject||input.subject.length>255||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254)throw new ApiError(401,'INVALID_GOOGLE_IDENTITY');
  // Reserved admin addresses can never obtain platform authority by a new signup.
  if(['mo.dowaik@gmail.com','nayra112002@gmail.com'].includes(email))return null;
  const collision=await db.prepare(`SELECT 1 AS taken FROM _playza_auth_users WHERE lower(json_extract(record_json,'$.email'))=?
    UNION ALL SELECT 1 FROM profiles WHERE lower(email)=?
    UNION ALL SELECT 1 FROM _playza_auth_identities WHERE json_extract(record_json,'$.provider')='google'
      AND coalesce(json_extract(record_json,'$.provider_id'),json_extract(record_json,'$.identity_data.sub'))=?
    UNION ALL SELECT 1 FROM playza_runtime_google_recovery WHERE subject=? OR lower(verified_email)=? LIMIT 1`)
    .bind(email,email,input.subject,input.subject,email).first();
  if(collision)return null;
  const id=crypto.randomUUID(),identityId=crypto.randomUUID(),now=new Date().toISOString();
  const name=(typeof input.name==='string'?input.name.trim():'').slice(0,100)||email.split('@')[0].slice(0,100);
  const account={id,email,encrypted_password:null,email_confirmed_at:now,confirmed_at:now,
    banned_until:null,deleted_at:null,is_anonymous:false,raw_app_meta_data:{provider:'google',providers:['google'],role:'member'},
    raw_user_meta_data:{name}};
  const identity={id:identityId,user_id:id,provider:'google',provider_id:input.subject,
    identity_data:{sub:input.subject,email,email_verified:true}};
  const token=Buffer.from(crypto.getRandomValues(new Uint8Array(48))).toString('hex'),hash=await sha256(token);
  try {
    await db.batch([
      db.prepare('INSERT INTO _playza_auth_users(id,record_json) VALUES (?,?)').bind(id,JSON.stringify(account)),
      db.prepare('INSERT INTO _playza_auth_identities(id,user_id,record_json) VALUES (?,?,?)').bind(identityId,id,JSON.stringify(identity)),
      db.prepare(`INSERT INTO profiles(id,email,role,name,join_date,created_at,is_active,member_plan,community_visible,
         availability_days,interested_sports) VALUES (?,?,'member',?,?,?,1,'free',0,'[]','[]')`)
       .bind(id,email,name,now.slice(0,10),now),
      db.prepare("INSERT INTO playza_runtime_sessions(token_hash,user_id,created_at,last_seen_at,provider) VALUES (?,?,?,?,'google')").bind(hash,id,now,now)
    ]);
  } catch(error) {
    if(/UNIQUE constraint failed|constraint failed/i.test(String(error))) {
      // A simultaneous callback may have created exactly this verified subject.
      try{return await googleSession(db,input);}catch(e){if(e instanceof ApiError)throw e;throw error;}
    }
    throw error;
  }
  const user=publicUser(account);user.app_metadata.provider='google';return {token,user};
}
