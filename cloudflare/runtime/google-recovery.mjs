import { googleSession } from './auth.mjs';
import { ApiError,accountAllowed,publicUser,sha256,uuid } from './security.mjs';

// Operator-approved recovery of one migrated Gmail account whose Google
// identity was lost upstream. Only the trusted server's verified Google token
// can reach this endpoint. Never enable general email-based account merging.
export async function migratedGoogleSession(db,input,approvedUserId) {
  try{return await googleSession(db,input);}
  catch(error){if(!(error instanceof ApiError)||error.code!=='GOOGLE_ACCOUNT_LINK_REQUIRED')throw error;}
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
