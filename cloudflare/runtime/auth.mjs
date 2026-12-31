import { profileJson } from './account.mjs';
import { ApiError, accountAllowed, publicUser, sha256, uuid } from './security.mjs';

export async function passwordAccount(db,input) {
  if(typeof input.email!=='string'||input.email.length>254||!input.email.includes('@')||
    typeof input.ipHash!=='string'||!/^[0-9a-f]{64}$/.test(input.ipHash))throw new ApiError(400,'INVALID_LOGIN');
  const email=input.email.trim().toLowerCase(),window=Math.floor(Date.now()/900000),emailHash=await sha256(email);
  const results=await db.batch([
    db.prepare('DELETE FROM playza_runtime_login_limits WHERE bucket_start<?').bind(window-2),
    ...['email:'+emailHash,'ip:'+input.ipHash].map(key=>db.prepare(`INSERT INTO playza_runtime_login_limits(bucket_key,bucket_start,attempts) VALUES (?,?,1) ON CONFLICT(bucket_key,bucket_start) DO UPDATE SET attempts=attempts+1 RETURNING attempts`).bind(key,window)),
  ]);
  if(results[1].results[0].attempts>10||results[2].results[0].attempts>30)throw new ApiError(429,'TOO_MANY_ATTEMPTS');
  const result=await db.prepare(`SELECT record_json FROM _playza_auth_users WHERE lower(json_extract(record_json,'$.email'))=? LIMIT 2`).bind(email).all();
  const account=result.results.length===1?JSON.parse(result.results[0].record_json):null;
  if(!account || !accountAllowed(account))return {account:null};
  return {account:{id:account.id,password_hash:account.encrypted_password}};
}
export async function issueSession(db,input) {
  if(!uuid(input.userId)||typeof input.verifiedHash!=='string'||!input.verifiedHash)throw new ApiError(400,'INVALID_LOGIN');
  const row=await db.prepare('SELECT record_json FROM _playza_auth_users WHERE id=?').bind(input.userId).first();
  const account=row?JSON.parse(row.record_json):null;
  if(!accountAllowed(account)||account.encrypted_password!==input.verifiedHash)throw new ApiError(401,'INVALID_LOGIN');
  const token=Buffer.from(crypto.getRandomValues(new Uint8Array(48))).toString('hex'),hash=await sha256(token),now=new Date().toISOString();
  // Recheck credentials and ban state in the write, so a concurrent ban/reset
  // cannot issue a session based on the earlier lookup.
  const result=await db.prepare(`INSERT INTO playza_runtime_sessions(token_hash,user_id,created_at,last_seen_at)
    SELECT ?,id,?,? FROM _playza_auth_users WHERE id=? AND json_extract(record_json,'$.encrypted_password')=?
    AND json_extract(record_json,'$.deleted_at') IS NULL AND
    (json_extract(record_json,'$.banned_until') IS NULL OR julianday(json_extract(record_json,'$.banned_until'))<=julianday('now'))`).bind(hash,now,now,input.userId,input.verifiedHash).run();
  if(result.meta.changes!==1)throw new ApiError(401,'INVALID_LOGIN');
  return {token,user:publicUser(account)};
}
export async function sessionDetails(db,session) {
  const profile=await db.prepare('SELECT * FROM profiles WHERE id=?').bind(session.account.id).first();
  await db.prepare('UPDATE playza_runtime_sessions SET last_seen_at=? WHERE token_hash=? AND revoked_at IS NULL').bind(new Date().toISOString(),session.hash).run();
  const user=publicUser(session.account);user.app_metadata.provider=session.provider;
  return {user,profile:profileJson(profile,session.account)};
}
export async function revokeSession(db,session) {
  await db.prepare('UPDATE playza_runtime_sessions SET revoked_at=? WHERE token_hash=? AND revoked_at IS NULL').bind(new Date().toISOString(),session.hash).run();
  return {ok:true};
}

/** Called only by the server after Google's SDK verifies signature/aud/iss/nonce. */
export async function googleSession(db,input) {
  if(input.emailVerified!==true||typeof input.subject!=='string'||input.subject.length<1||input.subject.length>255||typeof input.email!=='string'||input.email.length>254)throw new ApiError(401,'INVALID_GOOGLE_IDENTITY');
  const matches=await db.prepare(`SELECT u.record_json FROM _playza_auth_identities i JOIN _playza_auth_users u ON u.id=i.user_id
    WHERE json_extract(i.record_json,'$.provider')='google' AND coalesce(json_extract(i.record_json,'$.provider_id'),json_extract(i.record_json,'$.identity_data.sub'))=? LIMIT 2`).bind(input.subject).all();
  // Preserve an existing verified identity association. Never silently merge two
  // accounts by a matching email or create a duplicate migrated player.
  if(matches.results.length!==1)throw new ApiError(409,'GOOGLE_ACCOUNT_LINK_REQUIRED');
  const account=JSON.parse(matches.results[0].record_json);
  if(!accountAllowed(account))throw new ApiError(403,'ACCOUNT_BLOCKED');
  if(account.email?.toLowerCase()!==input.email.toLowerCase())throw new ApiError(409,'GOOGLE_EMAIL_CHANGED');
  const token=Buffer.from(crypto.getRandomValues(new Uint8Array(48))).toString('hex'),hash=await sha256(token),now=new Date().toISOString();
  const result=await db.prepare(`INSERT INTO playza_runtime_sessions(token_hash,user_id,created_at,last_seen_at,provider)
    SELECT ?,u.id,?,?,'google' FROM _playza_auth_users u WHERE u.id=? AND lower(json_extract(u.record_json,'$.email'))=?
    AND json_extract(u.record_json,'$.deleted_at') IS NULL AND (json_extract(u.record_json,'$.banned_until') IS NULL OR julianday(json_extract(u.record_json,'$.banned_until'))<=julianday('now'))
    AND EXISTS(SELECT 1 FROM _playza_auth_identities i WHERE i.user_id=u.id AND json_extract(i.record_json,'$.provider')='google' AND coalesce(json_extract(i.record_json,'$.provider_id'),json_extract(i.record_json,'$.identity_data.sub'))=?)`)
    .bind(hash,now,now,account.id,input.email.toLowerCase(),input.subject).run();
  if(result.meta.changes!==1)throw new ApiError(401,'INVALID_GOOGLE_IDENTITY');
  const user=publicUser(account);user.app_metadata.provider='google';
  return {token,user};
}
